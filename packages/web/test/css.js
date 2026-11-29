/**
 * The page's styles as the tests read them. The CSS is in many files, each beside the code it
 * styles; index.html links them in the order the browser applies them.
 */
import fs from 'node:fs';

const publicDir = new URL('../public/', import.meta.url);

/** The stylesheets index.html links, in its order (paths under public/). */
export function stylesheets() {
  const html = fs.readFileSync(new URL('index.html', publicDir), 'utf8');
  return [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((m) => m[1]);
}

/** One stylesheet's text, by its path under public/ (for example 'styles/phone.css'). */
export const cssFile = (file) => fs.readFileSync(new URL(file, publicDir), 'utf8');

/** All of the page's CSS, in the order it's applied. */
export const pageCss = () => stylesheets().map(cssFile).join('\n');
