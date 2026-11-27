import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import './styles.css';
import { App } from './App';
import { Crash } from './components/Crash';
import { registerWorker } from './lib/device';
import { applyTheme } from './lib/theme';

applyTheme();

/* Never shown inside another site's frame (a click there would act on this person's signed-in session). The static
   host sets no frame header, so the page refuses here too. */
if (window.top !== window.self) {
  document.body.textContent = 'Open Puriflow Rewards directly.';
} else {
  registerWorker();
  createRoot(document.getElementById('root')!).render(<StrictMode><Crash><App /></Crash></StrictMode>);
}
