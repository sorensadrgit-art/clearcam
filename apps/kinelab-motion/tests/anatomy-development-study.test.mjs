import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEVELOPMENT_CATALOG, DEVELOPMENT_PROVENANCE_ID, searchStructures, validateCatalog,
} from '../src/anatomy/catalog.mjs';
import {
  DEVELOPMENT_ROUTES, projectDevelopmentSchematic, validateNeuroSchematic,
} from '../src/anatomy/neuro-schematic.mjs';
import { createDevelopmentStudyView } from '../src/anatomy/study-view.mjs';
import { createDevelopmentPractical } from '../src/anatomy/quiz-engine.mjs';

const ids = (rows) => rows.map(({ id }) => id);

test('the original catalog is searchable by alias without admitting meshes or clinical material', () => {
  assert.deepEqual(ids(searchStructures(DEVELOPMENT_CATALOG, '  WEST SWITCH  ')), ['fixture-west-gate']);
  assert.deepEqual(ids(searchStructures(DEVELOPMENT_CATALOG, '', { system: 'Terminals' })), [
    'fixture-west-terminal', 'fixture-east-terminal',
  ]);
  assert.equal(DEVELOPMENT_CATALOG.length, 7);
  assert.ok(DEVELOPMENT_CATALOG.every(({ meshId, clinicalNote, sourceRefs }) =>
    meshId === null && clinicalNote === '' && sourceRefs.length === 1 && sourceRefs[0] === DEVELOPMENT_PROVENANCE_ID));
  assert.ok(Object.isFrozen(DEVELOPMENT_CATALOG[0].aliases));
  assert.deepEqual(searchStructures([...DEVELOPMENT_CATALOG], ''), []);
  const [first] = DEVELOPMENT_CATALOG;
  const options = { sourceIds: [DEVELOPMENT_PROVENANCE_ID], meshIds: [] };
  assert.equal(validateCatalog([{ ...first, sourceRefs: ['fixture-unreviewed'] }], options), null);
  assert.equal(validateCatalog([{ ...first, meshId: 'fixture-unadmitted-mesh' }], options), null);
});

test('both original routes are ordered illustrative paths and must resolve to the branded catalog', () => {
  assert.deepEqual(DEVELOPMENT_ROUTES.map(({ pathIds }) => pathIds), [
    ['fixture-crown-junction', 'fixture-axial-relay', 'fixture-lower-hub', 'fixture-west-gate', 'fixture-west-terminal'],
    ['fixture-crown-junction', 'fixture-axial-relay', 'fixture-lower-hub', 'fixture-east-gate', 'fixture-east-terminal'],
  ]);
  assert.ok(DEVELOPMENT_ROUTES.every(({ interpretation }) => /illustrative/i.test(interpretation)));
  const route = {
    id: 'fixture-local-route', kind: 'schematic', sourceRef: DEVELOPMENT_PROVENANCE_ID,
    pathIds: ['fixture-west-gate', 'fixture-west-terminal'],
  };
  assert.equal(validateNeuroSchematic([route], [...DEVELOPMENT_CATALOG]), null);
  assert.equal(validateNeuroSchematic([{ ...route, pathIds: ['fixture-west-gate', 'fixture-no-such-object'] }], DEVELOPMENT_CATALOG), null);
  assert.ok(validateNeuroSchematic([route], DEVELOPMENT_CATALOG));
});

test('projection uses nonplanar geometry; axis orbit, depth order and zoom affect real points', () => {
  const front = projectDevelopmentSchematic({ yaw: 0, pitch: 0, zoom: 1 });
  const quarter = projectDevelopmentSchematic({ yaw: 90, pitch: 0, zoom: 1 });
  const back = projectDevelopmentSchematic({ yaw: 180, pitch: 0, zoom: 1 });
  const zoom = projectDevelopmentSchematic({ yaw: 0, pitch: 0, zoom: 2 });
  const meshes = ({ items }) => items.filter(({ kind }) => kind === 'mesh');
  const find = (frame, id) => meshes(frame).find((item) => item.id === id);
  const hub = 'fixture-lower-hub';
  const terminal = 'fixture-west-terminal';
  assert.equal(meshes(front).length, 7);
  assert.equal(front.items.filter(({ kind }) => kind === 'link').length, 6);
  assert.deepEqual(front.items.map(({ depth }) => depth), front.items.map(({ depth }) => depth).sort((a, b) => a - b));
  // The centered hub has zero world x but non-zero z. A quarter-turn about y moves it horizontally.
  assert.equal(find(front, hub).center[0], front.width / 2);
  assert.ok(find(quarter, hub).center[0] > front.width / 2);
  assert.notDeepEqual(meshes(front).map(({ id }) => id), meshes(back).map(({ id }) => id));
  assert.ok(find(zoom, terminal).center[0] < find(front, terminal).center[0]);
  assert.ok(meshes(quarter).every(({ faces }) => faces.length > 0
    && faces.every(({ points }) => points.length >= 3 && points.flat().every(Number.isFinite))));
});

test('selecting, isolating and changing opacity change projected structures, not just settings', () => {
  const view = createDevelopmentStudyView();
  assert.deepEqual(ids(view.search('  WEST SWITCH ')), ['fixture-west-gate']);
  assert.equal(view.isolate('selection'), false);
  assert.equal(view.select('fixture-missing'), false);
  assert.equal(view.select('fixture-west-gate'), true);
  assert.equal(view.isolate('selection'), true);
  assert.equal(view.setOpacity(.45), true);
  const frame = view.frame();
  assert.deepEqual(frame.items.map(({ id, kind, opacity, marked }) => ({ id, kind, opacity, marked })), [
    { id: 'fixture-west-gate', kind: 'mesh', opacity: .45, marked: true },
  ]);
  assert.equal(view.isolate('layer:Terminals'), true);
  assert.deepEqual(ids(view.visibleStructures()), ['fixture-west-terminal', 'fixture-east-terminal']);
  assert.equal(view.select('fixture-crown-junction'), true);
  assert.equal(view.state.isolation, 'all');
  assert.equal(view.visibleStructures().length, 7);
});

test('scoped view commands bound zoom and pitch, wrap yaw, and Home resets only the viewpoint', () => {
  const view = createDevelopmentStudyView();
  const initial = view.state;
  view.select('fixture-crown-junction');
  view.isolate('selection');
  view.setOpacity(.6);
  assert.equal(view.orbit(NaN, 2), false);
  assert.equal(view.handleKey('Escape'), false);
  assert.equal(view.handleKey('ArrowRight'), true);
  assert.notEqual(view.state.yaw, initial.yaw);
  assert.equal(view.handleKey('+'), true);
  assert.ok(view.state.zoom > initial.zoom);
  assert.equal(view.orbit(730, 200), true);
  assert.ok(view.state.yaw >= -180 && view.state.yaw < 180);
  assert.equal(view.state.pitch, 80);
  assert.equal(view.zoom(1000), true);
  assert.ok(view.state.zoom <= 3);
  assert.equal(view.handleKey('Home'), true);
  assert.deepEqual({ ...view.state, selectedId: null, isolation: 'all', opacity: 1 }, initial);
  assert.equal(view.state.selectedId, 'fixture-crown-junction');
  assert.equal(view.state.isolation, 'selection');
  assert.equal(view.state.opacity, .6);
});

test('a practical preview provides the same text and visual target without exposing its key', () => {
  const practical = createDevelopmentPractical();
  const view = practical.next();
  assert.deepEqual(Object.keys(view).sort(), ['choices', 'id', 'prompt', 'textPrompt']);
  assert.ok(view.textPrompt.length > view.prompt.length);
  assert.equal(practical.reveal(), null);
  assert.equal(practical.next(), null, 'a pending item cannot be skipped');
  const preview = practical.preview(view);
  assert.equal(preview.items.filter(({ marked }) => marked).length, 1);
  assert.ok(!JSON.stringify(preview).includes('fixture-'), 'visual coordinates have no target identifiers');
  assert.equal(practical.answer(view, 'invalid'), false);
  assert.equal(practical.reveal(), null);
  assert.equal(practical.answer(view, view.choices[0].id), true);
  assert.notEqual(practical.reveal(), null);
  assert.equal(practical.answer(view, view.choices[1].id), false);
  assert.equal(practical.score().answered, 1);
});

test('deterministic retries grade all authored answers and reject stale handles', () => {
  const practical = createDevelopmentPractical();
  const answers = {
    'fixture-p01': 'Crown junction',
    'fixture-p02': 'Lower hub',
    'fixture-p03': 'West gate',
    'fixture-p04': 'East terminal',
  };
  const attempt = () => {
    const views = [];
    let view;
    while ((view = practical.next())) {
      views.push(view);
      const answer = view.choices.find(({ text }) => text === answers[view.id]);
      assert.ok(answer, `no independently expected answer on ${view.id}`);
      assert.equal(practical.answer(view, answer.id), true);
      assert.equal(practical.reveal().correct, true);
    }
    assert.deepEqual(practical.score(), { correct: 4, answered: 4, total: 4 });
    return views;
  };
  const first = attempt();
  practical.reset();
  assert.equal(practical.preview(first[0]), null);
  assert.equal(practical.answer(first[0], first[0].choices[0].id), false);
  assert.equal(practical.reveal(), null);
  const retry = attempt();
  assert.deepEqual(retry, first);
  assert.notEqual(retry[0], first[0]);
});

test('every practical visual mark points at the same fictional object as its authored text clue', () => {
  const practical = createDevelopmentPractical();
  const targets = new Map([
    ['fixture-p01', 'fixture-crown-junction'], ['fixture-p02', 'fixture-lower-hub'],
    ['fixture-p03', 'fixture-west-gate'], ['fixture-p04', 'fixture-east-terminal'],
  ]);
  const front = projectDevelopmentSchematic({ yaw: 0, pitch: 0 });
  for (let n = 0; n < targets.size; n += 1) {
    const item = practical.next();
    const target = front.items.find(({ id }) => id === targets.get(item.id));
    const preview = practical.preview(item);
    const [marked] = preview.items.filter(({ marked }) => marked);
    assert.deepEqual(marked.center, target.center);
    assert.ok(marked.center[0] - marked.radius > 0 && marked.center[0] + marked.radius < front.width);
    assert.ok(marked.center[1] - marked.radius > 0 && marked.center[1] + marked.radius < front.height);
    assert.equal(practical.answer(item, item.choices[0].id), true);
  }
});
