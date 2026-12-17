// MapLibre owns the root transform. Only children may scale or rotate.
export function addMapMarker(map, maplibregl, element, coordinate) {
  return new maplibregl.Marker({
    element,
    anchor: 'center',
    subpixelPositioning: true,
    pitchAlignment: 'viewport',
    rotationAlignment: 'viewport',
  }).setLngLat(coordinate).addTo(map);
}

export const MARKER_Z_INDEX = {
  SIGNAL: '5',
  STATION: '10',
  STATION_TURN: '15',
  INCIDENT: '20',
  STATION_HOVER: '25',
  USER_LOCATION: '30',
  STATION_SELECTED: '35',
  BUS: '40',
  SIGNAL_SELECTED: '45',
  BUS_HOVER: '55',
  SIGNAL_HOVER: '58',
  BUS_SELECTED: '60',
};
