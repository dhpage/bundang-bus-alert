// Offline GBIS v2 responses for routing tests. Synthetic route IDs and trips.
const stops = [
  ['206000112', '야탑역.종합버스터미널', 127.1287, 37.4114],
  ['206000188', '미금역.청솔마을', 127.1088, 37.3502],
  ['206000224', '판교역남편', 127.1112, 37.3947],
  ['206000155', '서현역.AK플라자', 127.1235, 37.3851],
  ['206000556', '분기점(미정차)', 127.1210, 37.3701],
].map(([stationId, stationName, x, y]) => ({ stationId, stationName, x, y, regionName: '성남' }));

export const [yatap, migeum, pangyo, seohyeon] = stops;
export const lines = [
  [701, [0, 4, 1]], [702, [1, 0]], [703, [0, 3]], [704, [3, 1]],
  [705, [0, 2]], [706, [1, 3]], [707, [3, 0]], [708, [0, 4]], [709, [4, 1]],
].map(([routeName, indexes]) => ({
  routeName: String(routeName), routeId: '204000' + routeName,
  routeTypeCd: 13, routeTypeName: '일반형시내버스', regionName: '성남', companyName: '성남시내버스',
  stops: indexes.map((i, j) => ({ ...stops[i], stationSeq: j + 1 })),
}));

export function gbisFixture(routes = lines) {
  return {
    apiKey: 'test', geminiApiKey: '', now: '2026-12-16T12:00:00+09:00',
    fetchImpl: async input => {
      const url = new URL(input);
      const operation = url.pathname.split('/').at(-1);
      const stationId = url.searchParams.get('stationId');
      const keyword = url.searchParams.get('keyword') || '';
      const route = routes.find(r => r.routeId === url.searchParams.get('routeId'));
      const via = routes.flatMap(({ stops, ...info }) => stops
        .filter(s => s.stationId === stationId).map(s => ({ ...info, staOrder: s.stationSeq, stationId })));
      const body = {
        getBusStationListv2: { busStationList: stops.filter(s => s.stationName.includes(keyword)) },
        getBusStationAroundListv2: { busStationAroundList: stops },
        getBusStationViaRouteListv2: { busRouteList: via },
        getBusStationRouteListv2: { busRouteList: via },
        getBusRouteInfoItemv2: { busRouteInfoItem: route },
        getBusRouteStationListv2: { busRouteStationList: route?.stops.slice().reverse() },
        getBusArrivalListv2: { busArrivalList: via.map(v => ({
          ...v,
          predictTime1: 4,
          locationNo1: 2,
          ...(v.routeName === '704' || v.routeName === '705'
            ? { predictTime2: v.routeName === '704' ? 16 : 35, locationNo2: 10 }
            : {}),
        })) },
      }[operation];
      if (!body) throw new Error('Unexpected request for ' + operation);
      return Response.json({ msgHeader: { resultCode: 0 }, msgBody: body });
    },
  };
}

// GBIS GGD_RouteStationInfo_M.xlsx rows 8893–8896 and 8973–8976, 2026-12-15.
// Only IDs, names and sequence below are from the source. Map coordinates in browser tests are synthetic.
export const firstStops = [
  ['277104611', '차고지대기(미정차)', ''],
  ['206000167', '선경아파트', '07389'],
  ['206000166', '테크노파크.아파트동', '07291'],
  ['206000072', '야탑3치안센터', '07289'],
].map(([stationId, stationName, mobileNo], index) => ({ stationId, stationName, mobileNo, stationSeq: index + 1 }));
// Verified against GBIS official route metadata (searchRouteJson): 50 (204000012) & 60 (204000013).
export const originRoutes = [
  {
    routeName: '50',
    routeId: '204000012',
    upFirstTime: '05:00',
    upLastTime: '22:30',
    downFirstTime: '05:00',
    downLastTime: '22:30',
    peekAlloc: 7,
    nPeekAlloc: 17,
    provider: 'GBIS_PUBLIC',
    metadataProvider: 'GBIS_PUBLIC',
  },
  {
    routeName: '60',
    routeId: '204000013',
    upFirstTime: '05:00',
    upLastTime: '22:00',
    downFirstTime: '05:00',
    downLastTime: '22:10',
    peekAlloc: 15,
    nPeekAlloc: 25,
    provider: 'GBIS_PUBLIC',
    metadataProvider: 'GBIS_PUBLIC',
  },
];
