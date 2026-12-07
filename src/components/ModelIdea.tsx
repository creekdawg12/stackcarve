import { useId } from 'react';
import { useStore } from '../store';
import { useActions } from '../actions';
import { useDesign } from '../design/DesignContext';
import { MODEL_FILE_TYPES, MODEL_IDEAS, MODEL_MAKERS } from '../design/modelPrompt';
import { Disclosure } from './ui';

/**
 * A 3D model from a description, for when there is no model file: ChatGPT draws the subject as a
 * clay sculpture, an image-to-3D site turns that picture into a mesh, and the file comes back here.
 * StackCarve writes the prompt and points the way; the drawing and the modelling happen elsewhere.
 */
export function ModelIdeaBlock() {
  const d = useDesign();
  const { mesh } = useStore();
  const { pickMesh } = useActions();
  const id = useId();
  const ready = d.idea.trim().length > 0;
  const { use, link, prompt, sent, handOff, copyPrompt } = d.model;

  return <ol className="path">
    <li className={sent ? 'done' : ''}>
      <h3><span className="path-no" aria-hidden="true">1</span>Describe it</h3>
      <div className="chips" role="group" aria-label="Ideas">
        {MODEL_IDEAS[use].map(i => <button key={i.label} type="button" className={d.idea === i.idea ? 'chip active' : 'chip'} aria-pressed={d.idea === i.idea} onClick={() => d.setIdea(i.idea)}>{i.label}</button>)}
      </div>
      <textarea id={id} className="idea" rows={3} value={d.idea} onChange={e => d.setIdea(e.target.value)}
        placeholder={use === 'statue' ? 'Pick an idea above, or describe your own: a sitting fox, tail wrapped around its feet' : 'Pick an idea above, or describe your own: the head of an old sea captain in a cap'}
        aria-label="What should the model be?"/>
      {ready
        // A real link, so the browser opens it as a tap on a link and never as a blocked pop-up.
        ? <a className="btn strong wide" href={link} target="_blank" rel="noopener" onClick={handOff}>Open ChatGPT with the prompt</a>
        : <button type="button" className="btn strong wide" onClick={() => d.say('Describe what to make first, then the prompt can be written.')}>Open ChatGPT with the prompt</button>}
      <p className="hint">{sent
        ? 'Prompt handed over. Save the picture ChatGPT makes, then go on to step 2.'
        : 'ChatGPT draws it on your own plan, as a gray clay sculpture seen a little from one side. Save the picture it makes. With a photo of the subject already in hand, start at step 2.'}</p>
      <Disclosure title="The prompt" summary={use === 'statue' ? 'a statue, whole and stout' : 'a bust, bold and solid'}>
        <textarea className="prompt-text" aria-label="Prompt text" rows={11} value={prompt} readOnly spellCheck={false}/>
        <div className="btn-row">
          <button type="button" className="btn" onClick={copyPrompt}>Copy the prompt</button>
        </div>
      </Disclosure>
    </li>

    <li>
      <h3><span className="path-no" aria-hidden="true">2</span>Turn the picture into a 3D file</h3>
      <p className="hint">Give the picture to an image-to-3D site and download the model as {MODEL_FILE_TYPES}. Only the shape is used, so skip the texture where a site lets you.</p>
      <div className="makers">
        {MODEL_MAKERS.map(m => <a key={m.id} className="btn" href={m.url} target="_blank" rel="noopener">{m.name}</a>)}
      </div>
      <p className="hint">Each is its own service with its own sign-in, and what is free changes. When this was written, Hunyuan 3D and Tripo had free tiers with limits, and Meshy let only paid plans download from its current engine.</p>
    </li>

    <li className={mesh ? 'done' : ''}>
      <h3><span className="path-no" aria-hidden="true">3</span>Bring the file here</h3>
      <button type="button" className={sent && !mesh ? 'btn strong wide' : 'btn wide'} onClick={pickMesh}>{mesh ? 'Replace the model' : 'Choose the 3D file'}</button>
      <p className="hint">Then turn it to face you and generate. If the shape is off, ask ChatGPT to change the picture and run it through again.</p>
    </li>
  </ol>;
}
