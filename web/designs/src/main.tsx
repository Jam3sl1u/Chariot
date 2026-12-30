// One design per page load: moving between designs is a real navigation, so their styles never meet.
import { lazy, Suspense, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { DesignApp, type DesignScreens } from './core/app';
import { DESIGNS } from './list';

const screens = import.meta.glob<{ default: DesignScreens }>('./designs/*/index.tsx');
const id = location.pathname.split('/')[1]; const design = DESIGNS.find(entry => entry.id === id);
const Page = lazy(async (): Promise<{ default: ComponentType }> => {
  if (!design) return import('./gallery');
  document.title = `${design.name}, a Chariot redesign`;
  const module = await screens[`./designs/${design.id}/index.tsx`]();
  return { default: () => <DesignApp id={design.id} screens={module.default} /> };
});
createRoot(document.getElementById('root')!).render(<Suspense fallback={null}><Page /></Suspense>);
