import { createElement, type ComponentType } from 'react';

type Icons = Record<string, unknown>;
type IconProps = { size?: number | string; color?: string; strokeWidth?: number | string } & Record<string, unknown>;

/** Stands for an icon whose name does not exist, which happens in code that was not checked. */
const unknownIcon = (name: string): ComponentType<IconProps> => function UnknownIcon({ size = 24, color = 'currentColor', strokeWidth = 2, ...props }) {
  return createElement(
    'svg',
    { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: color, strokeWidth, strokeLinejoin: 'round', 'data-missing-icon': name, ...props },
    createElement('path', { d: 'm12 2 3 7 7 3-7 3-3 7-3-7-7-3 7-3z' }),
  );
};

/**
 * The icons of Lucide. Its package has each of them under three names, such as "Star", "StarIcon" and
 * "LucideStar", but the file for browsers only under the first. Names that Lucide does not know also
 * have a picture.
 */
export function iconsOf(lucide: Icons): Icons {
  const unknown = new Map<string, ComponentType<IconProps>>();
  return new Proxy(lucide, {
    get(icons, name) {
      if (name === '__esModule') return true;
      if (name === 'icons') return icons;
      if (name in icons || typeof name !== 'string' || !/^[A-Z]/.test(name)) return icons[name as string];
      const usual = [name.replace(/Icon$/, ''), name.replace(/^Lucide/, '')].find((other) => other in icons);
      if (usual) return icons[usual];
      if (!unknown.has(name)) {
        console.warn(`lucide-react has no icon with the name "${name}".`);
        unknown.set(name, unknownIcon(name));
      }
      return unknown.get(name);
    },
  });
}
