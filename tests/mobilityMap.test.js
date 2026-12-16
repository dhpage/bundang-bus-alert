import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMobilityDeviationGeoJson, mobilityCoordinate, syncMobilityLayer } from '../src/components/map/mobilityOverlay.js';

const plan = { legs: [
  { mode: 'WALK', coordinates: [[127, 37], [127.01, 37]] },
  { mode: 'BUS', coordinates: [[127, 37.01], [127.02, 37.01]] },
] };
const mobility = { tracking: true, deviated: true, position: { lng: 127.01, lat: 37.012 } };

test('validates coordinates without treating missing values as zero', () => {
  assert.equal(mobilityCoordinate({ lng: null, lat: 37 }), null);
  assert.equal(mobilityCoordinate({ lng: 127, lat: undefined }), null);
  assert.deepEqual(mobilityCoordinate({ lng: 127, lat: 37 }), [127, 37]);
});

test('deviation connects current position to nearest bus segment and updates with the plan', () => {
  const first = buildMobilityDeviationGeoJson(mobility, plan).features[0].geometry.coordinates;
  assert.deepEqual(first[0], [127.01, 37.012]);
  assert.ok(Math.abs(first[1][0] - 127.01) < 1e-8);
  assert.ok(Math.abs(first[1][1] - 37.01) < 1e-8);
  const rerouted = { legs: [{ mode: 'BUS', coordinates: [[127, 37.011], [127.02, 37.011]] }] };
  assert.ok(Math.abs(buildMobilityDeviationGeoJson(mobility, rerouted).features[0].geometry.coordinates[1][1] - 37.011) < 1e-8);
  assert.equal(buildMobilityDeviationGeoJson({ ...mobility, deviated: false }, plan).features.length, 0);
  assert.equal(buildMobilityDeviationGeoJson({ ...mobility, tracking: false }, plan).features.length, 0);
  assert.equal(buildMobilityDeviationGeoJson(mobility, { legs: [plan.legs[0]] }).features.length, 0);
});

test('deviation source is replaced on reroute and cleared when tracking stops', () => {
  const sources = new Map();
  const layers = new Map();
  const map = {
    getStyle: () => ({ layers: [] }),
    getSource: (id) => sources.get(id),
    getLayer: (id) => layers.get(id),
    addSource: (id, spec) => sources.set(id, { data: spec.data, setData(data) { this.data = data; } }),
    addLayer: (layer) => layers.set(layer.id, layer),
  };
  syncMobilityLayer(map, mobility, plan);
  const source = [...sources.values()][0];
  assert.equal(source.data.features.length, 1);
  syncMobilityLayer(map, { ...mobility, tracking: false }, plan);
  assert.equal(source.data.features.length, 0);
  assert.equal(layers.size, 1);
});
