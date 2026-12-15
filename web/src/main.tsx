import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { MotionConfig } from 'motion/react';
import { App } from './app';
import { Toasts } from './ui';

createRoot(document.getElementById('root')!).render(<StrictMode><MotionConfig reducedMotion="user"><Toasts><App /></Toasts></MotionConfig></StrictMode>);
