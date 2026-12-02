import { z } from 'zod';
import type { CheckResult } from './sandbox';
import { isWorkspacePath } from './validation';
export const criterionSchema = z.object({
  id:z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
  description:z.string().min(10).max(500),
  project:z.string().refine(value=>value==='.'||isWorkspacePath(value),'Invalid project'),
  kind:z.enum(['test','build','typecheck','security']),
}).strict();
export type AcceptanceCriterion = z.infer<typeof criterionSchema>;
export function addCriteria(current: AcceptanceCriterion[], input: unknown): AcceptanceCriterion[] {
  const incoming=z.array(criterionSchema).min(1).max(12).parse(input);
  const result=new Map(current.map(item=>[item.id,item]));
  for(const criterion of incoming){
    const previous=result.get(criterion.id);
    if(previous && JSON.stringify(previous)!==JSON.stringify(criterion))throw new Error('Existing criteria cannot be weakened or replaced');
    result.set(criterion.id,criterion);
  }
  if(result.size>12)throw new Error('At most 12 acceptance criteria');
  return [...result.values()];
}
export function evidenceReport(criteria: AcceptanceCriterion[],checks: CheckResult[],revision: string) {
  return criteria.map(criterion=>{
    const matching=checks.filter(check=>check.revision===revision&&(check.project||'.')===criterion.project&&check.kind===criterion.kind);
    const check=matching.at(-1);
    return {...criterion,status:check?.status||'missing',revision,
      note:'Status describes execution of the declared check, not proof that it fully tests this requirement.'};
  });
}
function resolveRelativeImport(fromPath: string, spec: string, files: Record<string, string>): string | null {
  if (!spec.startsWith('.')) return null;
  const parts = fromPath.split('/').slice(0, -1);
  for (const seg of spec.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  const base = parts.join('/');
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.jsx`,
    `${base}/index.ts`,
    `${base}/index.tsx`,
    `${base}/index.js`,
    `${base}/index.jsx`,
  ];
  return candidates.find(candidate => Object.prototype.hasOwnProperty.call(files, candidate)) ?? null;
}

/** Retrieval is lexical + 1-hop import-graph aware, never an instruction channel. */
export function findRelevantFiles(files: Record<string,string>,query: string) {
  const terms=[...new Set(query.toLowerCase().match(/[a-z0-9_]{3,}/g)||[])].slice(0,16);
  if(!terms.length)return [];
  const allowed=Object.entries(files).filter(([path])=>!/(^|\/)(\.env(?:\.|$)|node_modules\/|\.git\/)/.test(path));
  const scores=new Map<string,number>();
  for(const [path,content] of allowed){
    const score=terms.reduce((acc,term)=>acc+(path.toLowerCase().includes(term)?5:0)+(content.slice(0,100000).toLowerCase().includes(term)?1:0),0);
    if(score>0)scores.set(path,score);
  }
  const directMatches=[...scores.keys()];
  const importRe=/(?:from\s+|require\s*\(\s*|import\s*\(\s*)['"](\.[^'"]+)['"]/g;
  for(const matchedPath of directMatches){
    const content=files[matchedPath];
    if(!content)continue;
    let match: RegExpExecArray | null;
    importRe.lastIndex=0;
    while((match=importRe.exec(content.slice(0,100000)))!==null){
      const resolved=resolveRelativeImport(matchedPath,match[1],files);
      if(resolved && !/(^|\/)(\.env(?:\.|$)|node_modules\/|\.git\/)/.test(resolved)){
        scores.set(resolved,Math.max(scores.get(resolved)??0,0)+3);
      }
    }
  }
  return [...scores.entries()]
    .map(([path,score])=>({path,score}))
    .sort((a,b)=>b.score-a.score||a.path.localeCompare(b.path))
    .slice(0,20);
}
