import { promises as fs } from 'fs';

/**
 * Whether Docker did not get as far as running something, so that the result says nothing about the project.
 * Its exit code alone does not tell: Docker has 125 for its own problems, but newer versions end with 1 when
 * Docker is not running, just like a program in a container. What does tell is the file for `--cidfile`,
 * which gets the id of the container as soon as there is one.
 */
export async function neverRan(code: number | null, idFile: string): Promise<boolean> {
  return code === 125 || !await fs.readFile(idFile, 'utf8').catch(() => '');
}
