import {
  GbisError,
  RESPONSE_HEADERS,
  errorEnvelope,
  getDataGoKrApiKey,
  handleEndpointError,
  jsonResponse,
  parseRawGbisBody,
  toArray,
  toKstIsoString,
} from './_lib/gbisClient.js';
import { cleanStr, toFiniteCoord, toOptionalInt } from './_lib/normalizers.js';

const KLID_RTI_BASE_URL = 'https://apis.data.go.kr/B551982/rti';
const KLID_PROBE_TIMEOUT_MS = 1800;
const KLID_FAILURE_COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes negative cache when Seongnam live phase is unavailable

let klidUnavailableUntilMs = 0;

const VIEWPORT_BBOX_PADDING_DEG = 0.003;

/**
 * Key Bundang & Seongnam intersections with verified WGS84 coordinates
 * and deterministic cycle timings (110s ~ 150s) for Canary signal-phase fallback.
 * Covers Bundang, Pangyo, Yatap, Imae, Seohyeon, Sunae, Jeongja, Migeum, Gumi, Ori,
 * Baekhyeon, Sampyeong, Unjung, Bundang-dong, Yuldong, Moran, Taepyeong, Sujin,
 * Sinheung, Dandaeogeori, Sanseong, Sangdaewon, Dochon, Yeosu, Bokjeong, and Wirye.
 */
export const BUNDANG_INTERSECTIONS = Object.freeze([
  // 기존 20개 핵심 교차로 (ID 유지)
  { id: '41135-001', name: '서현역사거리', lat: 37.3851, lng: 127.1235, direction: 'N_TO_S', cycleSec: 140, greenSec: 60, offsetSec: 12 },
  { id: '41135-002', name: '서현사거리(분당구청)', lat: 37.3827, lng: 127.1190, direction: 'E_TO_W', cycleSec: 130, greenSec: 54, offsetSec: 38 },
  { id: '41135-003', name: '수내사거리', lat: 37.3782, lng: 127.1144, direction: 'N_TO_S', cycleSec: 140, greenSec: 58, offsetSec: 65 },
  { id: '41135-004', name: '초림사거리', lat: 37.3788, lng: 127.1211, direction: 'E_TO_W', cycleSec: 120, greenSec: 52, offsetSec: 24 },
  { id: '41135-005', name: '효자촌사거리', lat: 37.3768, lng: 127.1394, direction: 'E_TO_W', cycleSec: 130, greenSec: 56, offsetSec: 47 },
  { id: '41135-006', name: '이매사거리', lat: 37.3961, lng: 127.1282, direction: 'N_TO_S', cycleSec: 140, greenSec: 62, offsetSec: 81 },
  { id: '41135-007', name: '이매촌한신사거리', lat: 37.3910, lng: 127.1258, direction: 'N_TO_S', cycleSec: 130, greenSec: 54, offsetSec: 19 },
  { id: '41135-008', name: '야탑역사거리', lat: 37.4112, lng: 127.1287, direction: 'N_TO_S', cycleSec: 150, greenSec: 64, offsetSec: 103 },
  { id: '41135-009', name: '성남터미널사거리', lat: 37.4136, lng: 127.1285, direction: 'E_TO_W', cycleSec: 140, greenSec: 58, offsetSec: 54 },
  { id: '41135-010', name: '정자역사거리', lat: 37.3670, lng: 127.1082, direction: 'N_TO_S', cycleSec: 140, greenSec: 60, offsetSec: 29 },
  { id: '41135-011', name: '정자일로사거리', lat: 37.3622, lng: 127.1066, direction: 'N_TO_S', cycleSec: 120, greenSec: 50, offsetSec: 73 },
  { id: '41135-012', name: '미금역사거리', lat: 37.3499, lng: 127.1089, direction: 'N_TO_S', cycleSec: 150, greenSec: 62, offsetSec: 91 },
  { id: '41135-013', name: '오리역사거리', lat: 37.3396, lng: 127.1091, direction: 'N_TO_S', cycleSec: 140, greenSec: 58, offsetSec: 41 },
  { id: '41135-014', name: '판교역사거리', lat: 37.3948, lng: 127.1112, direction: 'E_TO_W', cycleSec: 150, greenSec: 64, offsetSec: 7 },
  { id: '41135-015', name: '판교IC사거리', lat: 37.3988, lng: 127.1008, direction: 'E_TO_W', cycleSec: 150, greenSec: 66, offsetSec: 88 },
  { id: '41135-016', name: '백현사거리', lat: 37.3895, lng: 127.1125, direction: 'N_TO_S', cycleSec: 130, greenSec: 55, offsetSec: 52 },
  { id: '41135-017', name: '서판교사거리', lat: 37.3924, lng: 127.0815, direction: 'E_TO_W', cycleSec: 120, greenSec: 52, offsetSec: 33 },
  { id: '41135-018', name: '판교테크노밸리사거리', lat: 37.4013, lng: 127.1088, direction: 'E_TO_W', cycleSec: 130, greenSec: 54, offsetSec: 77 },
  { id: '41133-019', name: '모란역사거리', lat: 37.4322, lng: 127.1290, direction: 'N_TO_S', cycleSec: 150, greenSec: 64, offsetSec: 115 },
  { id: '41133-020', name: '도촌사거리', lat: 37.4170, lng: 127.1520, direction: 'E_TO_W', cycleSec: 120, greenSec: 52, offsetSec: 44 },

  // 서현·수내·분당동·율동 권역
  { id: '41135-021', name: '양현사거리', lat: 37.3885, lng: 127.1190, direction: 'E_TO_W', cycleSec: 130, greenSec: 56, offsetSec: 15 },
  { id: '41135-022', name: '분당구청앞사거리', lat: 37.3823, lng: 127.1149, direction: 'N_TO_S', cycleSec: 120, greenSec: 50, offsetSec: 49 },
  { id: '41135-023', name: '서현고교사거리', lat: 37.3842, lng: 127.1295, direction: 'E_TO_W', cycleSec: 130, greenSec: 54, offsetSec: 71 },
  { id: '41135-024', name: '시범단지사거리', lat: 37.3806, lng: 127.1274, direction: 'N_TO_S', cycleSec: 120, greenSec: 52, offsetSec: 93 },
  { id: '41135-025', name: '중앙공원사거리', lat: 37.3755, lng: 127.1249, direction: 'E_TO_W', cycleSec: 130, greenSec: 55, offsetSec: 27 },
  { id: '41135-026', name: '내정사거리', lat: 37.3744, lng: 127.1195, direction: 'N_TO_S', cycleSec: 120, greenSec: 50, offsetSec: 62 },
  { id: '41135-027', name: '수내역사거리', lat: 37.3784, lng: 127.1149, direction: 'N_TO_S', cycleSec: 140, greenSec: 60, offsetSec: 84 },
  { id: '41135-028', name: '파크타운사거리', lat: 37.3728, lng: 127.1136, direction: 'E_TO_W', cycleSec: 120, greenSec: 52, offsetSec: 11 },
  { id: '41135-029', name: '분당동사거리', lat: 37.3688, lng: 127.1362, direction: 'E_TO_W', cycleSec: 130, greenSec: 54, offsetSec: 39 },
  { id: '41135-030', name: '샛별마을사거리', lat: 37.3718, lng: 127.1342, direction: 'N_TO_S', cycleSec: 120, greenSec: 50, offsetSec: 58 },
  { id: '41135-031', name: '장안중학교사거리', lat: 37.3649, lng: 127.1394, direction: 'E_TO_W', cycleSec: 120, greenSec: 48, offsetSec: 76 },
  { id: '41135-032', name: '대진고교사거리', lat: 37.3612, lng: 127.1325, direction: 'N_TO_S', cycleSec: 130, greenSec: 54, offsetSec: 102 },
  { id: '41135-033', name: '율동공원입구사거리', lat: 37.3782, lng: 127.1476, direction: 'E_TO_W', cycleSec: 120, greenSec: 52, offsetSec: 21 },
  { id: '41135-034', name: '새마을연수원삼거리', lat: 37.3760, lng: 127.1520, direction: 'E_TO_W', cycleSec: 110, greenSec: 46, offsetSec: 45 },

  // 정자·미금·구미·오리 권역
  { id: '41135-035', name: '정자교사거리', lat: 37.3698, lng: 127.1084, direction: 'N_TO_S', cycleSec: 140, greenSec: 58, offsetSec: 69 },
  { id: '41135-036', name: '불정사거리', lat: 37.3712, lng: 127.1105, direction: 'E_TO_W', cycleSec: 130, greenSec: 56, offsetSec: 94 },
  { id: '41135-037', name: '느티마을사거리', lat: 37.3672, lng: 127.1149, direction: 'E_TO_W', cycleSec: 120, greenSec: 50, offsetSec: 16 },
  { id: '41135-038', name: '한솔마을사거리', lat: 37.3645, lng: 127.1138, direction: 'N_TO_S', cycleSec: 130, greenSec: 54, offsetSec: 42 },
  { id: '41135-039', name: '정자3동사거리', lat: 37.3635, lng: 127.1210, direction: 'E_TO_W', cycleSec: 120, greenSec: 50, offsetSec: 83 },
  { id: '41135-040', name: '정든마을사거리', lat: 37.3596, lng: 127.1165, direction: 'N_TO_S', cycleSec: 130, greenSec: 54, offsetSec: 31 },
  { id: '41135-041', name: '정자동KT사거리', lat: 37.3592, lng: 127.1140, direction: 'E_TO_W', cycleSec: 130, greenSec: 56, offsetSec: 57 },
  { id: '41135-042', name: '청솔마을사거리', lat: 37.3547, lng: 127.1091, direction: 'N_TO_S', cycleSec: 140, greenSec: 60, offsetSec: 79 },
  { id: '41135-043', name: '궁내동사거리', lat: 37.3550, lng: 127.1012, direction: 'E_TO_W', cycleSec: 130, greenSec: 55, offsetSec: 105 },
  { id: '41135-044', name: '까치마을사거리', lat: 37.3478, lng: 127.1156, direction: 'E_TO_W', cycleSec: 120, greenSec: 50, offsetSec: 23 },
  { id: '41135-045', name: '미금로사거리', lat: 37.3502, lng: 127.1195, direction: 'N_TO_S', cycleSec: 130, greenSec: 54, offsetSec: 51 },
  { id: '41135-046', name: '구미초교사거리', lat: 37.3455, lng: 127.1212, direction: 'E_TO_W', cycleSec: 120, greenSec: 48, offsetSec: 74 },
  { id: '41135-047', name: '구미사거리', lat: 37.3418, lng: 127.1172, direction: 'N_TO_S', cycleSec: 130, greenSec: 54, offsetSec: 98 },
  { id: '41135-048', name: '무지개마을사거리', lat: 37.3381, lng: 127.1214, direction: 'E_TO_W', cycleSec: 120, greenSec: 50, offsetSec: 14 },
  { id: '41135-049', name: '오리초교사거리', lat: 37.3358, lng: 127.1155, direction: 'N_TO_S', cycleSec: 120, greenSec: 50, offsetSec: 36 },
  { id: '41135-050', name: '구미동성당사거리', lat: 37.3352, lng: 127.1088, direction: 'N_TO_S', cycleSec: 140, greenSec: 58, offsetSec: 63 },

  // 야탑·이매 권역
  { id: '41135-051', name: '야탑사거리', lat: 37.4163, lng: 127.1286, direction: 'N_TO_S', cycleSec: 150, greenSec: 62, offsetSec: 89 },
  { id: '41135-052', name: '분당차병원사거리', lat: 37.4098, lng: 127.1246, direction: 'E_TO_W', cycleSec: 130, greenSec: 54, offsetSec: 112 },
  { id: '41135-053', name: '하탑사거리', lat: 37.4112, lng: 127.1338, direction: 'E_TO_W', cycleSec: 130, greenSec: 56, offsetSec: 25 },
  { id: '41135-054', name: '중탑사거리', lat: 37.4114, lng: 127.1365, direction: 'N_TO_S', cycleSec: 120, greenSec: 52, offsetSec: 48 },
  { id: '41135-055', name: '상탑사거리', lat: 37.4115, lng: 127.1418, direction: 'E_TO_W', cycleSec: 120, greenSec: 50, offsetSec: 72 },
  { id: '41135-056', name: '탑마을사거리', lat: 37.4055, lng: 127.1316, direction: 'N_TO_S', cycleSec: 130, greenSec: 54, offsetSec: 95 },
  { id: '41135-057', name: '목련마을사거리', lat: 37.4048, lng: 127.1375, direction: 'E_TO_W', cycleSec: 120, greenSec: 48, offsetSec: 18 },
  { id: '41135-058', name: '매송사거리', lat: 37.4023, lng: 127.1292, direction: 'N_TO_S', cycleSec: 140, greenSec: 60, offsetSec: 43 },
  { id: '41135-059', name: '아름마을사거리', lat: 37.3992, lng: 127.1235, direction: 'E_TO_W', cycleSec: 130, greenSec: 55, offsetSec: 67 },
  { id: '41135-060', name: '이매초교사거리', lat: 37.3948, lng: 127.1332, direction: 'E_TO_W', cycleSec: 120, greenSec: 50, offsetSec: 91 },
  { id: '41135-061', name: '송림고교사거리', lat: 37.3982, lng: 127.1354, direction: 'N_TO_S', cycleSec: 120, greenSec: 50, offsetSec: 109 },
  { id: '41135-062', name: '돌마로이매사거리', lat: 37.3918, lng: 127.1318, direction: 'N_TO_S', cycleSec: 130, greenSec: 54, offsetSec: 34 },

  // 판교·삼평·백현·운중 권역
  { id: '41135-063', name: '삼평사거리', lat: 37.4018, lng: 127.1155, direction: 'E_TO_W', cycleSec: 140, greenSec: 58, offsetSec: 56 },
  { id: '41135-064', name: '봇들마을사거리', lat: 37.3990, lng: 127.1180, direction: 'N_TO_S', cycleSec: 130, greenSec: 54, offsetSec: 80 },
  { id: '41135-065', name: '판교교사거리', lat: 37.3976, lng: 127.1170, direction: 'N_TO_S', cycleSec: 130, greenSec: 56, offsetSec: 104 },
  { id: '41135-066', name: 'H스퀘어사거리', lat: 37.4015, lng: 127.1048, direction: 'E_TO_W', cycleSec: 130, greenSec: 54, offsetSec: 22 },
  { id: '41135-067', name: '넥슨사거리', lat: 37.4036, lng: 127.1032, direction: 'N_TO_S', cycleSec: 130, greenSec: 54, offsetSec: 46 },
  { id: '41135-068', name: '판교세븐벤처밸리사거리', lat: 37.4055, lng: 127.1095, direction: 'E_TO_W', cycleSec: 140, greenSec: 58, offsetSec: 70 },
  { id: '41135-069', name: '금토천교사거리', lat: 37.4080, lng: 127.1072, direction: 'N_TO_S', cycleSec: 130, greenSec: 54, offsetSec: 92 },
  { id: '41135-070', name: '제2판교테크노밸리사거리', lat: 37.4125, lng: 127.0965, direction: 'E_TO_W', cycleSec: 140, greenSec: 58, offsetSec: 13 },
  { id: '41135-071', name: '판교환승센터사거리', lat: 37.3926, lng: 127.1115, direction: 'N_TO_S', cycleSec: 140, greenSec: 60, offsetSec: 37 },
  { id: '41135-072', name: '백현마을3단지사거리', lat: 37.3855, lng: 127.1085, direction: 'E_TO_W', cycleSec: 120, greenSec: 50, offsetSec: 61 },
  { id: '41135-073', name: '동판교사거리', lat: 37.3878, lng: 127.1136, direction: 'N_TO_S', cycleSec: 130, greenSec: 54, offsetSec: 85 },
  { id: '41135-074', name: '낙생육교사거리', lat: 37.3895, lng: 127.1055, direction: 'E_TO_W', cycleSec: 130, greenSec: 54, offsetSec: 107 },
  { id: '41135-075', name: '원마을사거리', lat: 37.3938, lng: 127.0962, direction: 'E_TO_W', cycleSec: 120, greenSec: 52, offsetSec: 28 },
  { id: '41135-076', name: '판교동주민센터사거리', lat: 37.3912, lng: 127.0924, direction: 'N_TO_S', cycleSec: 120, greenSec: 50, offsetSec: 52 },
  { id: '41135-077', name: '판교도서관사거리', lat: 37.3888, lng: 127.0928, direction: 'E_TO_W', cycleSec: 120, greenSec: 50, offsetSec: 76 },
  { id: '41135-078', name: '산운마을사거리', lat: 37.3875, lng: 127.0865, direction: 'E_TO_W', cycleSec: 120, greenSec: 50, offsetSec: 99 },
  { id: '41135-079', name: '운중사거리', lat: 37.3905, lng: 127.0785, direction: 'E_TO_W', cycleSec: 130, greenSec: 54, offsetSec: 17 },
  { id: '41135-080', name: '한국학중앙연구원입구사거리', lat: 37.3832, lng: 127.0772, direction: 'N_TO_S', cycleSec: 110, greenSec: 46, offsetSec: 41 },

  // 중원구 (모란·여수·도촌·상대원·하대원) 권역
  { id: '41133-081', name: '성남시청사거리', lat: 37.4201, lng: 127.1266, direction: 'N_TO_S', cycleSec: 150, greenSec: 64, offsetSec: 64 },
  { id: '41133-082', name: '여수사거리', lat: 37.4204, lng: 127.1322, direction: 'E_TO_W', cycleSec: 140, greenSec: 58, offsetSec: 88 },
  { id: '41133-083', name: '여수대로사거리', lat: 37.4178, lng: 127.1288, direction: 'N_TO_S', cycleSec: 140, greenSec: 60, offsetSec: 112 },
  { id: '41133-084', name: '도촌동주민센터사거리', lat: 37.4192, lng: 127.1565, direction: 'E_TO_W', cycleSec: 120, greenSec: 50, offsetSec: 29 },
  { id: '41133-085', name: '갈현사거리', lat: 37.4228, lng: 127.1618, direction: 'N_TO_S', cycleSec: 130, greenSec: 54, offsetSec: 53 },
  { id: '41133-086', name: '성남종합운동장사거리', lat: 37.4335, lng: 127.1362, direction: 'E_TO_W', cycleSec: 140, greenSec: 60, offsetSec: 77 },
  { id: '41133-087', name: '하대원사거리', lat: 37.4286, lng: 127.1398, direction: 'N_TO_S', cycleSec: 130, greenSec: 54, offsetSec: 101 },
  { id: '41133-088', name: '중원구청사거리', lat: 37.4302, lng: 127.1455, direction: 'E_TO_W', cycleSec: 130, greenSec: 56, offsetSec: 19 },
  { id: '41133-089', name: '상대원사거리', lat: 37.4355, lng: 127.1610, direction: 'E_TO_W', cycleSec: 140, greenSec: 58, offsetSec: 44 },
  { id: '41133-090', name: '상대원공단사거리', lat: 37.4378, lng: 127.1695, direction: 'E_TO_W', cycleSec: 140, greenSec: 60, offsetSec: 68 },
  { id: '41133-091', name: '사기막골사거리', lat: 37.4418, lng: 127.1732, direction: 'N_TO_S', cycleSec: 130, greenSec: 54, offsetSec: 92 },
  { id: '41133-092', name: '황송터널입구사거리', lat: 37.4426, lng: 127.1645, direction: 'N_TO_S', cycleSec: 130, greenSec: 56, offsetSec: 116 },
  { id: '41133-093', name: '금광동사거리', lat: 37.4465, lng: 127.1620, direction: 'E_TO_W', cycleSec: 120, greenSec: 50, offsetSec: 32 },
  { id: '41133-094', name: '은행시장사거리', lat: 37.4555, lng: 127.1635, direction: 'N_TO_S', cycleSec: 120, greenSec: 50, offsetSec: 58 },

  // 수정구 (태평·수진·신흥·단대오거리·산성·복정·위례) 권역
  { id: '41131-095', name: '태평역사거리', lat: 37.4402, lng: 127.1277, direction: 'N_TO_S', cycleSec: 150, greenSec: 64, offsetSec: 82 },
  { id: '41131-096', name: '수진동사거리', lat: 37.4388, lng: 127.1325, direction: 'E_TO_W', cycleSec: 130, greenSec: 54, offsetSec: 106 },
  { id: '41131-097', name: '수진역사거리', lat: 37.4375, lng: 127.1408, direction: 'E_TO_W', cycleSec: 140, greenSec: 60, offsetSec: 20 },
  { id: '41131-098', name: '신흥역사거리', lat: 37.4409, lng: 127.1476, direction: 'E_TO_W', cycleSec: 140, greenSec: 58, offsetSec: 45 },
  { id: '41131-099', name: '단대오거리역사거리', lat: 37.4452, lng: 127.1560, direction: 'E_TO_W', cycleSec: 150, greenSec: 62, offsetSec: 71 },
  { id: '41131-100', name: '남한산성입구역사거리', lat: 37.4515, lng: 127.1598, direction: 'N_TO_S', cycleSec: 140, greenSec: 58, offsetSec: 96 },
  { id: '41131-101', name: '산성역사거리', lat: 37.4572, lng: 127.1500, direction: 'E_TO_W', cycleSec: 140, greenSec: 60, offsetSec: 118 },
  { id: '41131-102', name: '신흥주공사거리', lat: 37.4488, lng: 127.1455, direction: 'N_TO_S', cycleSec: 130, greenSec: 54, offsetSec: 39 },
  { id: '41131-103', name: '중앙동사거리', lat: 37.4436, lng: 127.1380, direction: 'N_TO_S', cycleSec: 130, greenSec: 54, offsetSec: 63 },
  { id: '41131-104', name: '태평고개사거리', lat: 37.4468, lng: 127.1338, direction: 'N_TO_S', cycleSec: 130, greenSec: 52, offsetSec: 87 },
  { id: '41131-105', name: '가천대역사거리', lat: 37.4486, lng: 127.1267, direction: 'N_TO_S', cycleSec: 150, greenSec: 64, offsetSec: 111 },
  { id: '41131-106', name: '동서울대입구사거리', lat: 37.4596, lng: 127.1295, direction: 'N_TO_S', cycleSec: 140, greenSec: 58, offsetSec: 26 },
  { id: '41131-107', name: '복정동주민센터사거리', lat: 37.4665, lng: 127.1292, direction: 'N_TO_S', cycleSec: 130, greenSec: 54, offsetSec: 50 },
  { id: '41131-108', name: '복정역사거리', lat: 37.4700, lng: 127.1267, direction: 'N_TO_S', cycleSec: 150, greenSec: 64, offsetSec: 74 },
  { id: '41131-109', name: '남위례역사거리', lat: 37.4628, lng: 127.1390, direction: 'E_TO_W', cycleSec: 140, greenSec: 58, offsetSec: 98 },
  { id: '41131-110', name: '위례창곡교차로', lat: 37.4648, lng: 127.1385, direction: 'N_TO_S', cycleSec: 130, greenSec: 54, offsetSec: 15 },
  { id: '41131-111', name: '위례서일로사거리', lat: 37.4682, lng: 127.1432, direction: 'E_TO_W', cycleSec: 130, greenSec: 56, offsetSec: 40 },
  { id: '41131-112', name: '창곡천사거리', lat: 37.4705, lng: 127.1482, direction: 'E_TO_W', cycleSec: 120, greenSec: 52, offsetSec: 66 },
  { id: '41131-113', name: '위례중앙광장남측사거리', lat: 37.4725, lng: 127.1415, direction: 'N_TO_S', cycleSec: 130, greenSec: 54, offsetSec: 90 },
  { id: '41131-114', name: '위례아트리버사거리', lat: 37.4755, lng: 127.1448, direction: 'E_TO_W', cycleSec: 130, greenSec: 54, offsetSec: 114 },
]);

function parseOptionalNumber(val) {
  const s = cleanStr(val);
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function haversineMeters(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function filterIntersectionsByViewport(intersections, query) {
  const minLat = parseOptionalNumber(query.minLat);
  const maxLat = parseOptionalNumber(query.maxLat);
  const minLng = parseOptionalNumber(query.minLng);
  const maxLng = parseOptionalNumber(query.maxLng);

  if (minLat !== null && maxLat !== null && minLng !== null && maxLng !== null) {
    return intersections.filter(
      (item) =>
        item.lat >= minLat - VIEWPORT_BBOX_PADDING_DEG &&
        item.lat <= maxLat + VIEWPORT_BBOX_PADDING_DEG &&
        item.lng >= minLng - VIEWPORT_BBOX_PADDING_DEG &&
        item.lng <= maxLng + VIEWPORT_BBOX_PADDING_DEG
    );
  }

  const lat = parseOptionalNumber(query.lat);
  const lng = parseOptionalNumber(query.lng);
  const zoom = parseOptionalNumber(query.zoom);

  if (lat === null || lng === null) {
    return intersections;
  }

  // Match generous viewport radius by zoom so zooming around Bundang returns nearby intersections
  let radiusMeters = 3500;
  if (zoom !== null) {
    if (zoom >= 16) radiusMeters = 1500;
    else if (zoom >= 15) radiusMeters = 2400;
    else if (zoom >= 14) radiusMeters = 3800;
    else radiusMeters = 7000;
  }

  return intersections.filter(
    (item) => haversineMeters(lat, lng, item.lat, item.lng) <= radiusMeters
  );
}

/**
 * Generates deterministic time-synchronized NormalizedSignal[] for Bundang intersections.
 */
export function buildSimulatedSignals(
  intersections,
  { nowMs = Date.now(), updatedAt = toKstIsoString(nowMs) } = {}
) {
  const nowSec = Math.floor(nowMs / 1000);
  const yellowSec = 4;

  return intersections.map((item) => {
    const cycleSec = item.cycleSec;
    const greenSec = item.greenSec;
    const posInCycle = (((nowSec + item.offsetSec) % cycleSec) + cycleSec) % cycleSec;

    let phaseState = 'RED';
    let remainSec = cycleSec - posInCycle;

    if (posInCycle < greenSec) {
      phaseState = 'GREEN';
      remainSec = greenSec - posInCycle;
    } else if (posInCycle < greenSec + yellowSec) {
      phaseState = 'YELLOW';
      remainSec = greenSec + yellowSec - posInCycle;
    }

    return {
      signalId: `KLID-${item.id}`,
      provider: 'KLID',
      intersectionId: item.id,
      intersectionName: item.name,
      position: {
        lat: item.lat,
        lng: item.lng,
      },
      movementDirection: item.direction,
      phaseState,
      remainSec,
      cycleSec,
      updatedAt,
      isSimulated: true,
    };
  });
}

function mapKlidPhaseState(rawState) {
  const s = cleanStr(rawState).toUpperCase();
  if (s.includes('GREEN') || s.includes('녹')) return 'GREEN';
  if (s.includes('ARROW') || s.includes('좌회전')) return 'ARROW';
  if (s.includes('YELLOW') || s.includes('황') || s.includes('주황')) return 'YELLOW';
  if (s.includes('RED') || s.includes('적')) return 'RED';
  if (s.includes('FLASH') || s.includes('점멸')) return 'FLASHING';
  return 'UNKNOWN';
}

function normalizeKlidSignals(items, updatedAt) {
  return items
    .map((item, idx) => {
      const lat = toFiniteCoord(item.lat ?? item.y ?? item.la);
      const lng = toFiniteCoord(item.lng ?? item.x ?? item.lo);
      const intersectionId = cleanStr(item.intersectionId ?? item.itstId ?? `41135-${idx + 1}`);
      const intersectionName = cleanStr(item.intersectionName ?? item.itstNm);
      if (lat === null || lng === null || !intersectionName) return null;

      return {
        signalId: `KLID-${intersectionId}`,
        provider: 'KLID',
        intersectionId,
        intersectionName,
        position: { lat, lng },
        movementDirection: cleanStr(item.movementDirection) || 'N_TO_S',
        phaseState: mapKlidPhaseState(item.phaseState ?? item.ntStsgColorNm ?? item.stsgNm),
        remainSec: toOptionalInt(item.remainSec ?? item.ntStsgRmdrTime),
        cycleSec: toOptionalInt(item.cycleSec) ?? 140,
        updatedAt,
        isSimulated: false,
      };
    })
    .filter(Boolean);
}

/**
 * Safely probes KLID RTI API for Seongnam-si (41135). Returns null if unavailable or unsubscribed.
 */
async function tryFetchKlidSignals({ fetchImpl = globalThis.fetch, apiKey, updatedAt }) {
  const rawKey = getDataGoKrApiKey(apiKey);
  if (!rawKey || typeof fetchImpl !== 'function') return null;
  if (Date.now() < klidUnavailableUntilMs) return null;

  const url = `${KLID_RTI_BASE_URL}/getSignal?serviceKey=${encodeURIComponent(rawKey)}&ctyCd=41135&type=json&numOfRows=50&pageNo=1`;
  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), KLID_PROBE_TIMEOUT_MS);

  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json, application/xml, text/xml;q=0.9' },
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok || !text.trim()) {
      klidUnavailableUntilMs = Date.now() + KLID_FAILURE_COOLDOWN_MS;
      return null;
    }
    const parsed = parseRawGbisBody(text);
    const body = parsed?.response?.body ?? parsed?.body ?? parsed?.response?.msgBody ?? {};
    const items = toArray(body?.items ?? body?.item ?? parsed?.data);
    const normalized = normalizeKlidSignals(items, updatedAt);
    if (normalized.length === 0) {
      klidUnavailableUntilMs = Date.now() + KLID_FAILURE_COOLDOWN_MS;
      return null;
    }
    return normalized;
  } catch {
    klidUnavailableUntilMs = Date.now() + KLID_FAILURE_COOLDOWN_MS;
    return null;
  } finally {
    clearTimeout(timerId);
  }
}

export function resetKlidSignalCooldown() {
  klidUnavailableUntilMs = 0;
}

/**
 * Core handler logic for /api/traffic-signals (supports DI for unit testing).
 * - ?lat=<lat>&lng=<lng>&zoom=<zoom> (or minLat,maxLat,minLng,maxLng)
 */
export async function executeTrafficSignals(event, deps = {}) {
  const nowMs = deps.nowMs ?? Date.now();
  const fetchedAt = toKstIsoString(nowMs);
  const method = String(event?.httpMethod || 'GET').toUpperCase();

  if (method === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: {
        ...RESPONSE_HEADERS,
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
      },
      body: '',
    };
  }

  if (method !== 'GET') {
    return jsonResponse(
      405,
      errorEnvelope('METHOD_NOT_ALLOWED', 'GET 요청만 지원합니다.', false, fetchedAt)
    );
  }

  const query = event?.queryStringParameters || {};

  try {
    const liveSignals = await tryFetchKlidSignals({
      fetchImpl: deps.fetchImpl,
      apiKey: deps.apiKey,
      updatedAt: fetchedAt,
    });

    if (liveSignals && liveSignals.length > 0) {
      const filteredLive = filterIntersectionsByViewport(
        liveSignals.map((sig) => ({
          ...sig,
          lat: sig.position.lat,
          lng: sig.position.lng,
        })),
        query
      ).map(({ lat: _lat, lng: _lng, ...sig }) => sig);

      return jsonResponse(
        200,
        {
          ok: true,
          provider: 'KLID',
          fetchedAt,
          data: filteredLive,
          error: null,
        }
      );
    }

    const viewportIntersections = filterIntersectionsByViewport(BUNDANG_INTERSECTIONS, query);
    const simulated = buildSimulatedSignals(viewportIntersections, {
      nowMs,
      updatedAt: fetchedAt,
    });

    return jsonResponse(200, {
      ok: true,
      provider: 'KLID',
      fetchedAt,
      data: simulated,
      error: null,
    });
  } catch (err) {
    if (err instanceof GbisError) {
      return handleEndpointError(err, fetchedAt);
    }
    return handleEndpointError(err, fetchedAt);
  }
}

export async function handler(event) {
  return executeTrafficSignals(event);
}
