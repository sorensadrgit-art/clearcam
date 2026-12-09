// Original non-anatomical primitives, cues, and mock review records for tests only.
// No educational review, external source, license grant, or release rights are claimed.
const license = 'synthetic-original';
const sourceRefs = ['study-invented-work'];
const attribution = { license, sourceRefs };
const record = (id, name, aliases, system, meshId, description, role, clinicalNote = '') => ({
  id, name, aliases, system, region: 'Test bench', side: 'none', meshId,
  description, function: role, clinicalNote, ...attribution,
});
const tetrahedron = (id, x, y, color) => ({
  id, color, ...attribution,
  vertices: [[x - .4, y - .3, .3], [x + .4, y - .3, .3], [x, y + .4, .3], [x, y, -.6]],
  triangles: [[0, 1, 2], [1, 0, 3], [2, 1, 3], [0, 2, 3]],
});

export const STUDY_SAMPLE_TEXT = JSON.stringify({
  schema: 'kinelab-study-release/v1',
  id: 'study-solids-sample',
  version: 1,
  classification: 'synthetic-test',
  title: 'Invented solids atlas',
  review: {
    educator: { id: 'study-test-education', status: 'approved', reviewer: 'Synthetic test harness', scope: 'educational-accuracy' },
    rights: { id: 'study-test-rights', status: 'approved', reviewer: 'Synthetic test harness', scope: 'static-study-distribution' },
  },
  licenses: [{ id: license, notice: 'Original geometry for tests only; no release rights claimed.', termsUrl: null, evidenceRef: 'study-test-rights' }],
  sources: [{ id: 'study-invented-work', title: 'Invented solids notes', credit: 'KineLab test authors',
    section: 'Test bench description', url: null, license }],
  structures: [
    record('study-copper', 'Copper spindle', ['warm connector'], 'Connectors', 'study-mesh-copper',
      'The solid at the lower left of the invented workbench.', 'Connects the two points in this fiction.',
      'This invented example has no clinical interpretation.'),
    record('study-indigo', 'Indigo block', ['sky pivot'], 'Stops', 'study-mesh-indigo',
      'The solid at the upper right of the invented workbench.', 'Marks the end of the invented route.'),
    record('study-paper', 'Paper marker', ['paper cue'], 'Stops', null,
      'A text-only station not drawn in the scene.', 'Marks the page margin in the invented notes.'),
  ],
  geometry: { units: 'unitless-schematic', meshes: [
    tetrahedron('study-mesh-copper', -1.4, -.55, [214, 132, 74]),
    tetrahedron('study-mesh-indigo', 1.1, .85, [100, 140, 242]),
  ] },
  routes: [{ id: 'study-bench-route', label: 'Invented bench route', kind: 'schematic',
    pathIds: ['study-copper', 'study-indigo', 'study-paper'], limitation: 'The final station is text only.', ...attribution }],
  questions: [
    { id: 'study-item-solid', kind: 'identification', focusId: 'study-indigo',
      prompt: 'Which solid is marked?', textPrompt: 'Which solid sits at the upper right of the invented bench?',
      choices: ['study-copper', 'study-indigo', 'study-paper'], correctChoiceId: 'study-indigo',
      feedback: 'The upper right solid marks the end of the drawn route.', ...attribution },
    { id: 'study-item-connection', kind: 'function', focusId: null,
      prompt: 'What links the invented bench?', textPrompt: 'Which station connects two points in the invented model?',
      choices: ['study-paper', 'study-indigo', 'study-copper'], correctChoiceId: 'study-copper',
      feedback: 'The lower left solid is the connector in this fiction.', ...attribution },
  ],
});

export function syntheticStudyManifest(text = STUDY_SAMPLE_TEXT) {
  return {
    activeId: 'study-solids-sample',
    entries: [{
      id: 'study-solids-sample', version: 1, classification: 'synthetic-test',
      educatorReviewId: 'study-test-education', rightsReviewId: 'study-test-rights',
      byteLength: 3598, sha256: '2131382a9792f02f25fbc25c34414f42eb31dd0a987382be97d44bbb24a72097',
      bytes: new TextEncoder().encode(text),
    }],
  };
}

const place = (mesh, scale, center) => ({ ...mesh,
  vertices: mesh.vertices.map((point) => point.map((value, axis) => value * scale + center[axis])),
});

// A function-only item keeps this fixture focused on the home atlas framing.
export function edgeStudyText() {
  const pack = JSON.parse(STUDY_SAMPLE_TEXT);
  pack.geometry.meshes = pack.geometry.meshes.map(({ id, color }, i) =>
    place(tetrahedron(id, 0, 0, color), .6, [i ? 2.6 : 1.2, i ? -2.73 : -2.77, 2.65]));
  pack.questions = pack.questions.filter(({ kind }) => kind === 'function');
  return JSON.stringify(pack);
}

export function overlappingStudyText() {
  const pack = JSON.parse(STUDY_SAMPLE_TEXT);
  pack.geometry.meshes[1] = place(tetrahedron('study-mesh-indigo', 0, 0, [250, 72, 18]), .65, [0, 0, 0]);
  // Twelve blue foreground solids cover the target and ring in the front view.
  pack.geometry.meshes[0].color = [38, 60, 230];
  for (let i = 0; i < 12; i += 1) {
    const meshId = `study-cover-mesh-${i}`;
    pack.geometry.meshes.push(place(tetrahedron(meshId, 0, 0, [38, 60, 230]), 3.8, [0, 0, .8 + i * .075]));
    pack.structures.push(record(`study-cover-${i}`, `Invented cover ${i + 1}`, [], 'Covers', meshId,
      'A foreground solid in this synthetic scene.', 'Covers the test target.'));
  }
  pack.questions.splice(1);
  pack.questions[0].textPrompt = 'Which solid marks the end of the invented route?';
  return JSON.stringify(pack);
}

export function overlappingStudyManifest() {
  const manifest = syntheticStudyManifest(overlappingStudyText());
  Object.assign(manifest.entries[0], {
    byteLength: 10280, sha256: 'fd3b8092bb295b18bffab73591c2d26e5a8feb9efd2a2e766728105ccdd2361f',
  });
  return manifest;
}

// Generated solids that stress the final cue rather than the source topology.
export function challengeStudyText(variant) {
  if (variant === 'asymmetric-atlas') {
    const pack = JSON.parse(edgeStudyText());
    pack.geometry.meshes.pop();
    pack.structures[1].meshId = null;
    pack.geometry.meshes[0].vertices = [[-.04, .55, .3], [.04, .55, .3], [0, .59, .3], [0, -.55, -.6]]
      .map((point) => point.map((n, axis) => n + [2.4, 1.6, 2.2][axis]));
    return JSON.stringify(pack);
  }
  const pack = JSON.parse(overlappingStudyText());
  const [copper, indigo] = pack.geometry.meshes;
  if (variant === 'tall') {
    pack.geometry.meshes.splice(2);
    pack.structures.splice(3);
    copper.vertices = [[-.39, -.10, .08], [-.17, -.10, .08], [-.28, .10, .08], [-.28, 0, -.09]];
    indigo.vertices = [[-.13, -.95, .08], [.13, -.95, .08], [0, .95, .08], [0, -.9, -.10]];
  } else if (variant === 'tiny' || variant === 'sliver') {
    copper.vertices = copper.vertices.map(([x, y, z]) => [x + 1.4, y, z]);
    indigo.vertices = indigo.vertices.map(([x, y, z]) => variant === 'tiny'
      ? [x * .024, y * .024, z * .024] : [x * .00003, y, z]);
  } else {
    throw new Error('Unknown Study test fixture');
  }
  return JSON.stringify(pack);
}

// Mock reference metadata exercises URL/terms display. The content is invented;
// these fixture records are not evidence of rights or educator review.
export function attributionStudyText() {
  const pack = JSON.parse(STUDY_SAMPLE_TEXT);
  pack.classification = 'educational-reference';
  pack.licenses = [{ id: 'CC-BY-4.0', notice: 'Fixture reuse terms, for this test only.',
    termsUrl: 'https://creativecommons.org/licenses/by/4.0/', evidenceRef: 'study-test-rights' }];
  pack.sources = [];
  function cite(row, key, title, credit, section) {
    const id = `study-fixture-${key}`;
    pack.sources.push({ id, title, credit, section, license: 'CC-BY-4.0', url: `https://example.invalid/${key}/` });
    Object.assign(row, { sourceRefs: [id], license: 'CC-BY-4.0' });
  }
  cite(pack.structures[0], 'copper', 'Connector description notes', 'Connector text author', 'Description §1');
  cite(pack.structures[1], 'indigo', 'Stop description notes', 'Stop text author', 'Description §2');
  cite(pack.structures[2], 'paper', 'Margins description notes', 'Margin text author', 'Description §3');
  cite(pack.geometry.meshes[0], 'connector-mesh', 'Fixture connector mesh', 'Connector mesh author', 'Mesh revision A');
  cite(pack.geometry.meshes[1], 'stop-mesh', 'Fixture stop mesh', 'Stop mesh author', 'Mesh revision B');
  pack.geometry.meshes.reverse(); // The description must resolve its actual mesh ID, not match by index.
  cite(pack.routes[0], 'bench-route', 'Fixture bench route', 'Route author', 'Route drawing 7');
  cite(pack.questions[0], 'stop-item', 'The answer is Indigo block', 'Marked-solid exam author', 'Practical item 14');
  cite(pack.questions[1], 'connector-item', 'The answer is Copper spindle', 'Connector exam author', 'Practical item 18');
  return JSON.stringify(pack);
}
