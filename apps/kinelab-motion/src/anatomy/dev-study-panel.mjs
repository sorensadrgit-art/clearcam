import { DEVELOPMENT_REFERENCE_NOTICE } from './catalog.mjs';
import { createDevelopmentPractical } from './quiz-engine.mjs';
import { loadStudyRelease, LOCAL_STUDY_RELEASE_INVENTORY } from './study-release.mjs';
import { createStudyExplorer, createStudyScene, paintStudyScene, studyButton, studyElement } from './study-view.mjs';

let nextPanelId = 0;

function buildStudio(doc, prefix, release) {
  const content = studyElement(doc, 'div', null, 'dev-study__content');
  const atlas = studyElement(doc, 'div', null, 'dev-study__content');
  const practical = release ? release.createPractical() : createDevelopmentPractical();
  const exam = studyElement(doc, 'section', null, `dev-study__practical${release ? ' dev-study__release-practical' : ''}`);
  exam.hidden = true;

  const examTitle = studyElement(doc, 'h3', 'Practical exam');
  examTitle.id = `${prefix}-practical`;
  exam.setAttribute('aria-labelledby', examTitle.id);
  const area = studyElement(doc, 'div', null, 'dev-study__content');
  const mode = studyElement(doc, 'label', null, 'dev-study__mode dev-study__responsive-cue');
  const textOnly = studyElement(doc, 'input');
  textOnly.type = 'checkbox';
  mode.append(textOnly, studyElement(doc, 'span', 'Text-only cues'));
  let currentFigure = null;
  let currentPrompt = null;
  const textPrompt = 'Choose the structure described by the text cue.';
  textOnly.addEventListener('change', () => {
    if (currentFigure) currentFigure.hidden = textOnly.checked;
    if (currentPrompt) currentPrompt.node.textContent = textOnly.checked ? textPrompt : currentPrompt.authored;
  });

  const start = studyButton(doc, 'Start practical', startAttempt, 'dev-study__primary');
  const intro = studyElement(doc, 'div', null, 'dev-study__toolbar');
  intro.append(studyElement(doc, 'p', release ? 'Explore the atlas, then try its practical questions.'
    : 'Explore the model, then identify its fictional structures in a four-question practical.'), start);
  atlas.append(intro, createStudyExplorer(doc, prefix, release));

  const back = studyButton(doc, 'Back to atlas', () => {
    practical.reset();
    currentFigure = null;
    currentPrompt = null;
    area.replaceChildren();
    exam.hidden = true;
    atlas.hidden = false;
    start.focus();
  });
  const examHeader = studyElement(doc, 'div', null, 'dev-study__toolbar');
  examHeader.append(examTitle, back);
  exam.append(examHeader, studyElement(doc, 'p', 'Choose an answer, then submit to see feedback. The questions are about this model only.'), mode, area);
  content.append(atlas, exam);

  function startAttempt() {
    practical.reset();
    atlas.hidden = true;
    exam.hidden = false;
    renderNext();
  }

  function renderNext() {
    const item = practical.next();
    const score = practical.score();
    currentFigure = null;
    currentPrompt = null;
    const progress = studyElement(doc, 'h4', item ? `Question ${score.answered + 1} of ${score.total}` : 'Results');
    progress.tabIndex = -1;
    if (!item) {
      mode.hidden = true;
      area.replaceChildren(progress, studyElement(doc, 'p', `${score.correct} of ${score.total} correct.`, 'dev-study__result'),
        studyButton(doc, 'Retry same questions', startAttempt, 'dev-study__primary'));
      progress.focus();
      return;
    }

    const form = studyElement(doc, 'form', null, 'dev-study__content');
    const cue = studyElement(doc, 'p', `Text cue: ${item.textPrompt}`, 'dev-study__cue');
    cue.id = `${prefix}-cue`;
    const preview = practical.preview(item);
    const scene = preview?.items && createStudyScene(doc, 'One structure is outlined. Its equivalent description is below.');
    mode.hidden = !scene;
    if (scene) {
      paintStudyScene(scene, preview);
      currentFigure = studyElement(doc, 'figure', null, 'dev-study__figure dev-study__responsive-cue');
      currentFigure.hidden = textOnly.checked;
      currentFigure.append(scene, studyElement(doc, 'figcaption', 'The dashed outline marks the target.', 'dev-study__muted'));
      form.append(currentFigure);
      if (release) form.append(studyElement(doc, 'p',
        'The view is too narrow to show the visual cue. Use the text cue below.', 'dev-study__small-cue dev-study__muted'));
    } else if (preview) {
      form.append(studyElement(doc, 'p', 'The visual cue is unavailable. Use the text cue below.', 'dev-study__muted'));
    }
    form.append(cue);

    const fieldset = studyElement(doc, 'fieldset', null, 'dev-study__answers');
    fieldset.setAttribute('aria-describedby', cue.id);
    const legend = studyElement(doc, 'legend');
    if (scene && release) {
      const node = studyElement(doc, 'span', textOnly.checked ? textPrompt : item.prompt, 'dev-study__responsive-cue');
      currentPrompt = { node, authored: item.prompt };
      legend.append(node, studyElement(doc, 'span', textPrompt, 'dev-study__small-cue'));
    } else legend.textContent = release && preview ? textPrompt : item.prompt;
    fieldset.append(legend);
    const validation = studyElement(doc, 'p', null, 'dev-study__validation');
    validation.setAttribute('role', 'status');
    const radioButtons = item.choices.map(({ id, text }) => {
      const input = studyElement(doc, 'input');
      input.type = 'radio';
      input.name = `${prefix}-answer`;
      input.value = id;
      input.addEventListener('change', () => { validation.textContent = ''; });
      const label = studyElement(doc, 'label', null, 'dev-study__answer');
      label.append(input, studyElement(doc, 'span', text));
      fieldset.append(label);
      return input;
    });
    const submit = studyButton(doc, 'Submit answer', null, 'dev-study__primary');
    submit.type = 'submit';
    const feedback = studyElement(doc, 'p', null, 'dev-study__result');
    feedback.hidden = true;
    feedback.tabIndex = -1;
    const next = studyButton(doc, score.answered + 1 === score.total ? 'See results' : 'Next question', () => {
      if (form.parentNode === area && practical.reveal()) renderNext();
    }, 'dev-study__primary');
    next.hidden = true;
    form.append(fieldset, validation, submit, feedback, next);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (form.parentNode !== area || practical.reveal()) return;
      const checked = radioButtons.find((input) => input.checked);
      if (!checked) {
        validation.textContent = 'Choose an answer before submitting.';
        radioButtons[0].focus();
        return;
      }
      if (!practical.answer(item, checked.value)) return;
      const result = practical.reveal();
      const answer = item.choices.find(({ id }) => id === result.correctChoiceId).text;
      validation.textContent = '';
      feedback.textContent = `${result.correct ? 'Correct!' : 'Not quite.'} Correct answer: ${answer}. ${result.feedback}`;
      fieldset.disabled = true;
      submit.hidden = true;
      feedback.hidden = false;
      next.hidden = false;
      feedback.focus();
    });
    area.replaceChildren(progress, form);
    progress.focus();
  }

  return content;
}

/**
 * The caller owns host visibility and the Motion-side controls. Mount is inert.
 * open() resolves true only for the current, ready entry; false on cancellation,
 * an unavailable stop/view, or after disposal. close() notifies onReturn once.
 */
export function mountDevelopmentStudy({ host, stopLive, onReturn = () => {},
  releaseInventory = LOCAL_STUDY_RELEASE_INVENTORY } = {}) {
  const doc = host?.ownerDocument;
  if (!doc || typeof host.append !== 'function' || typeof stopLive !== 'function' || typeof onReturn !== 'function') {
    throw new TypeError('Study requires a DOM host and a Motion stop callback.');
  }
  const prefix = `kinelab-dev-study-${++nextPanelId}`;
  let current = null;
  let disposed = false;
  let stopBarrier = Promise.resolve();

  function finish(notify) {
    const entry = current;
    if (!entry) return false;
    current = null;
    entry.abort.abort();
    entry.cancel(false);
    entry.root?.remove();
    entry.root = null;
    if (notify) {
      try { onReturn(); } finally {
        if (!current && !disposed && entry.trigger?.isConnected && entry.trigger !== doc.body
          && (!doc.activeElement || doc.activeElement === doc.body)) entry.trigger.focus?.();
      }
    }
    return true;
  }

  function close() { return finish(true); }
  function dispose() {
    disposed = true;
    finish(false);
  }

  function prepare(entry) {
    const root = studyElement(doc, 'section', null, 'dev-study');
    entry.root = root;
    const head = studyElement(doc, 'header', null, 'dev-study__header');
    const title = studyElement(doc, 'h2', 'Anatomy Study');
    title.id = `${prefix}-heading`;
    title.tabIndex = -1;
    root.setAttribute('aria-labelledby', title.id);
    const info = studyElement(doc, 'div', null, 'dev-study__heading');
    info.append(studyElement(doc, 'p', 'LOCAL DEVELOPMENT · CAMERA-FREE', 'dev-study__eyebrow'), title);
    const back = studyButton(doc, 'Return to Motion', () => { if (current === entry) close(); });
    head.append(info, back);
    const notice = studyElement(doc, 'div', null, 'dev-study__notice');
    notice.hidden = true;
    const status = studyElement(doc, 'p', 'Stopping live Motion before opening Study…', 'dev-study__status');
    status.setAttribute('role', 'status');
    root.append(head, notice, status);
    root.addEventListener('keydown', (event) => {
      if (current !== entry || event.defaultPrevented || event.key !== 'Escape'
        || ['input', 'select', 'option'].includes(event.target?.localName)) return;
      event.preventDefault();
      close();
    });
    host.append(root);
    title.focus();
    return { status, notice };
  }

  function describeContent(notice, release) {
    if (!release) {
      notice.append(studyElement(doc, 'p', 'Illustrative fictional model. It does not represent human anatomy and is not for clinical use.'),
        studyElement(doc, 'p', DEVELOPMENT_REFERENCE_NOTICE),
        studyElement(doc, 'p', 'Provenance: original KineLab development schematic and examples; no external assets or sources.', 'dev-study__muted'));
    } else {
      const disclaimer = release.classification === 'synthetic-test'
        ? 'Synthetic test content only. This is not human anatomy, an educational approval, or a clinical model.'
        : 'Educational reference only. Not to scale, not patient-specific, and not for diagnosis or clinical decisions.';
      notice.append(studyElement(doc, 'p', `${release.title} · version ${release.version}`), studyElement(doc, 'p', disclaimer));
    }
    notice.hidden = false;
  }

  async function activate(entry) {
    if (current !== entry) return false;
    const { status, notice } = prepare(entry);
    // A cancelled stop may still be settling. Serialize it before asking Motion
    // to stop again; an older answer can never authorize a newer entry.
    const stop = stopBarrier.then(() => current === entry ? stopLive() : false);
    stopBarrier = stop.then(() => undefined, () => undefined);
    let stopped;
    try { stopped = await stop; } catch { stopped = false; }
    if (current !== entry) return false;
    if (stopped === false) {
      status.textContent = 'Study unavailable: Motion did not stop. Return to Motion before trying again.';
      return false;
    }
    status.textContent = 'Checking bundled Study content…';
    const result = await loadStudyRelease(releaseInventory, { signal: entry.abort.signal });
    if (current !== entry) return false;
    if (result.kind === 'unavailable') {
      status.textContent = 'Study unavailable: the bundled reference was not admitted. Return to Motion before trying again.';
      return false;
    }
    const release = result.kind === 'admitted' ? result.content : null;
    let content;
    try { content = buildStudio(doc, prefix, release); } catch {
      status.textContent = 'Study unavailable: the local Study view could not be prepared. Return to Motion before trying again.';
      return false;
    }
    if (current !== entry) return false;
    describeContent(notice, release);
    entry.root.append(content);
    status.textContent = 'Study ready. Motion is stopped. Returning does not start the camera.';
    return true;
  }

  async function open() {
    if (disposed) return false;
    if (current) return current.result;
    const entry = { trigger: doc.activeElement, abort: new AbortController() };
    current = entry;
    const cancelled = new Promise((resolve) => { entry.cancel = resolve; });
    entry.result = Promise.race([Promise.resolve().then(() => activate(entry)), cancelled]);
    return entry.result;
  }

  return Object.freeze({ open, close, dispose });
}
