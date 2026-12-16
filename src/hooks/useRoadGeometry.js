import { useEffect, useMemo, useState } from 'react';
import { fetchRouteShape } from '../services/routeShapeApi.js';
import { sliceRouteGeometry } from '../engine/routeGeometry.js';

export function applyRoadShapes(plan, shapes) {
  if (!plan) return null;
  const legs = plan.legs.map(leg => {
    if (leg.mode !== 'BUS' || (leg.geometrySource && leg.geometrySource !== 'station_fallback')) return leg;
    const shape = shapes.get(String(leg.routeId));
    const coordinates = shape?.coordinates?.length >= 2
      ? sliceRouteGeometry(shape.coordinates, leg) : [];
    return coordinates.length >= 2
      ? { ...leg, coordinates, geometrySource: shape.geometrySource }
      : { ...leg, geometrySource: 'station_fallback' };
  });
  return { ...plan, legs };
}

// Only the selected route(s) cost a lookup. Never apply an old response by leg index.
export function useRoadGeometry(routeId, plan) {
  const [shapes, setShapes] = useState(() => new Map());
  const key = JSON.stringify([...new Set([routeId, ...(plan?.legs || [])
    .filter(l => l.mode === 'BUS').map(l => l.routeId)].filter(Boolean).map(String))]);
  useEffect(() => {
    let live = true;
    const ids = JSON.parse(key);
    setShapes(previous => new Map([...previous].filter(([id]) => ids.includes(id))));
    for (const id of ids) {
      fetchRouteShape(id).then(shape => {
        if (live && shape?.coordinates?.length >= 2) {
          setShapes(previous => new Map(previous).set(id, shape));
        }
      }).catch(() => { /* The station polyline remains visible. */ });
    }
    return () => { live = false; };
  }, [key]);
  const roadPlan = useMemo(() => applyRoadShapes(plan, shapes), [plan, shapes]);
  return { roadPlan, shape: shapes.get(String(routeId)) };
}
