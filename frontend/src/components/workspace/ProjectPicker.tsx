import { Link } from 'react-router-dom';
import { useBlueprintList } from '../../hooks/useBlueprints';
import { ProjectGrid } from '../ProjectGrid';

/** What the workspace shows until a project is chosen. */
export function ProjectPicker() {
  const list = useBlueprintList('mine');
  return (
    <section className="project-gallery" aria-labelledby="project-picker-title">
      <header className="gallery-heading">
        <h1 id="project-picker-title">Choose a project</h1>
        <Link to="/create" className="ui-button ui-button--primary">New project</Link>
        <p>Open one to try it, change it in the chat, or edit its code.</p>
      </header>
      <ProjectGrid scope="mine" list={list} linkTo={(id) => `/agent/${id}`}>
        <h2>You have no projects yet</h2>
        <p><Link to="/create">Describe an app</Link>, and it will be here for you to change.</p>
      </ProjectGrid>
    </section>
  );
}
