import React, { useEffect, useState } from 'react';
import {
  loadMaterialIconMap,
  resolveMaterialIcon,
  subscribeMaterialIconMapLoaded,
} from '../../lib/resolveMaterialIcon';

export interface FileTypeIconProps {
  name: string;
  isFolder?: boolean;
  isOpen?: boolean;
  size?: number;
  className?: string;
}

/**
 * Renders an official VS Code Material Icon Theme SVG for a file or folder.
 */
export const FileTypeIcon: React.FC<FileTypeIconProps> = ({
  name,
  isFolder = false,
  isOpen = false,
  size = 15,
  className = '',
}) => {
  const [, setMapRevision] = useState(0);

  useEffect(() => {
    const unsubscribe = subscribeMaterialIconMapLoaded(() => {
      setMapRevision((v) => v + 1);
    });
    void loadMaterialIconMap();
    return unsubscribe;
  }, []);

  const { svgName, src } = resolveMaterialIcon(name, { isFolder, isOpen });
  const fallbackSrc = isFolder
    ? isOpen
      ? '/material-icons/folder-open.svg'
      : '/material-icons/folder.svg'
    : '/material-icons/file.svg';

  return (
    <img
      src={src}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      draggable={false}
      decoding="async"
      data-material-icon={svgName}
      onError={(e) => {
        const img = e.currentTarget;
        if (!img.dataset.fallbackApplied) {
          img.dataset.fallbackApplied = '1';
          img.src = fallbackSrc;
        }
      }}
      className={`shrink-0 select-none inline-block object-contain pointer-events-none ${className}`}
      style={{ width: size, height: size }}
    />
  );
};
