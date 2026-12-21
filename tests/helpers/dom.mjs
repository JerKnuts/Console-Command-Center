// A small browser stand-in for behavior tests. jsdom has no layout, so tests
// give elements explicit rectangles with place().
import { JSDOM } from 'jsdom';

const NAMES = [
  'window',
  'document',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLTextAreaElement',
  'HTMLDialogElement',
  'HTMLButtonElement',
  'MutationObserver',
  'CustomEvent',
  'Event',
  'KeyboardEvent',
  'MouseEvent',
  'Node',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'localStorage',
  'CSS',
];

export function createDom(html = '<!doctype html><body></body>') {
  const dom = new JSDOM(html, { pretendToBeVisual: true, url: 'https://osfui.example/console.command-center/main/index.html' });
  const saved = new Map(NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  for (const name of NAMES) {
    const value =
      name === 'CSS'
        ? { escape: (text) => String(text).replace(/[^a-zA-Z0-9_-]/g, (c) => '\\' + c) }
        : name === 'window'
          ? dom.window
          : name === 'getComputedStyle'
            ? dom.window.getComputedStyle.bind(dom.window)
            : dom.window[name];
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }
  // dialog.open is not implemented consistently; honor the attribute.
  dom.window.HTMLElement.prototype.scrollIntoView = function () {};
  // Anything without an explicit rectangle gets one stacked by document order,
  // so controls created later (like the controller keyboard) count as visible.
  dom.window.HTMLElement.prototype.getBoundingClientRect = function () {
    const index = [...this.ownerDocument.querySelectorAll('*')].indexOf(this);
    return { x: 0, y: index * 40, left: 0, top: index * 40, right: 100, bottom: index * 40 + 30, width: 100, height: 30 };
  };
  return {
    dom,
    document: dom.window.document,
    /** Give an element a rectangle so spatial navigation and visibility checks work. */
    place(element, x, y, width = 100, height = 30) {
      element.getBoundingClientRect = () => ({ x, y, left: x, top: y, right: x + width, bottom: y + height, width, height });
    },
    close() {
      dom.window.close();
      for (const [name, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete globalThis[name];
      }
    },
  };
}

/** A stand-in for the OSF UI bridge that records sends and lets a test fire events. */
export function fakeBridge() {
  const handlers = new Map();
  return {
    sent: [],
    send(name, payload) {
      this.sent.push([name, payload]);
    },
    on(name, handler) {
      handlers.set(name, handler);
    },
    emit(name, payload) {
      handlers.get(name)?.(payload);
    },
  };
}

export const BUTTON = { UP: 0x1, DOWN: 0x2, LEFT: 0x4, RIGHT: 0x8, START: 0x10, SELECT: 0x20, A: 0x1000, B: 0x2000, X: 0x4000, Y: 0x8000 };

/** Press and release one gamepad button. */
export function tap(bridge, id) {
  bridge.emit('ui.gamepad', { kind: 'button', button: { id, down: true } });
  bridge.emit('ui.gamepad', { kind: 'button', button: { id, down: false } });
}
