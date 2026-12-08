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
