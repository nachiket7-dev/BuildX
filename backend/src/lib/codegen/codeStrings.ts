/** Names and texts from a blueprint, safe to put into generated code. */

const NAME = /^[A-Za-z_$][\w$]*$/;

/** A text as code: 'It\'s here'. */
export const quote = (text: string) => `'${JSON.stringify(text).slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'")}'`;

/** A text as the value of a JSX attribute. */
export const attribute = (text: string) => (/["\\&{}<>\n\r]/.test(text) ? `{${quote(text)}}` : `"${text}"`);

/** A text between JSX tags. */
export const jsxText = (text: string) => (/[\\&{}<>\n\r]/.test(text) || text !== text.trim() ? `{${quote(text)}}` : text);

/** A name in an object or an interface. */
export const property = (name: string) => (NAME.test(name) ? name : quote(name));

/** The way to a property of an object: ".name" or "['first name']". */
export const member = (name: string) => (NAME.test(name) ? `.${name}` : `[${quote(name)}]`);

/** A line that explains a piece of code. */
export const comment = (text: string) => `/** ${text.replace(/\s+/g, ' ').replace(/\*\//g, '* /').trim()} */`;
