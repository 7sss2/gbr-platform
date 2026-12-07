import '@testing-library/jest-dom/vitest';
import { notifications } from '@mantine/notifications';
import '../lib/i18n';

// jsdom lacks the browser APIs Mantine relies on
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: (query: string) => ({
    matches: false, media: query, onchange: null,
    addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {},
    dispatchEvent: () => false,
  }),
});
class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }
window.ResizeObserver = window.ResizeObserver ?? (ResizeObserverStub as unknown as typeof ResizeObserver);
window.HTMLElement.prototype.scrollIntoView = () => {};

// Mantine keeps notifications in a module-level store (max 5 shown): start every test with none queued
afterEach(() => notifications.clean());
