import { useEffect } from 'react';

interface PageHeadProps {
  title?: string;
  description?: string;
  ogType?: string;
  ogUrl?: string;
}

const DEFAULT_TITLE = 'BuildX — AI App Architect';
const DEFAULT_DESCRIPTION =
  'Turn any app idea into a complete full-stack blueprint instantly with AI';

function upsertMeta(attr: 'name' | 'property', key: string, value: string): HTMLMetaElement {
  let el = document.querySelector(`meta[${attr}="${key}"]`) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', value);
  return el;
}

export function PageHead({ title, description, ogType = 'website', ogUrl }: PageHeadProps) {
  useEffect(() => {
    const resolvedTitle = title ? (/buildx/i.test(title) ? title : `${title} · BuildX`) : DEFAULT_TITLE;
    const resolvedDesc = description ?? DEFAULT_DESCRIPTION;
    const resolvedUrl = ogUrl || (typeof window !== 'undefined' ? window.location.href : '');

    document.title = resolvedTitle;

    const descMeta = upsertMeta('name', 'description', resolvedDesc);
    const ogTitleMeta = upsertMeta('property', 'og:title', resolvedTitle);
    const ogDescMeta = upsertMeta('property', 'og:description', resolvedDesc);
    const ogTypeMeta = upsertMeta('property', 'og:type', ogType);
    const ogUrlMeta = resolvedUrl ? upsertMeta('property', 'og:url', resolvedUrl) : null;
    const twCardMeta = upsertMeta('name', 'twitter:card', 'summary');
    const twTitleMeta = upsertMeta('name', 'twitter:title', resolvedTitle);
    const twDescMeta = upsertMeta('name', 'twitter:description', resolvedDesc);

    return () => {
      document.title = DEFAULT_TITLE;
      descMeta.setAttribute('content', DEFAULT_DESCRIPTION);
      ogTitleMeta.setAttribute('content', DEFAULT_TITLE);
      ogDescMeta.setAttribute('content', DEFAULT_DESCRIPTION);
      ogTypeMeta.setAttribute('content', 'website');
      if (ogUrlMeta) ogUrlMeta.setAttribute('content', '');
      twCardMeta.setAttribute('content', 'summary');
      twTitleMeta.setAttribute('content', DEFAULT_TITLE);
      twDescMeta.setAttribute('content', DEFAULT_DESCRIPTION);
    };
  }, [title, description, ogType, ogUrl]);

  return null;
}
