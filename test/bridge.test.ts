import {
  BRIDGE_GLOBAL,
  BridgeEnvelope,
  TOPPER_EVENT_SOURCE,
  TOPPER_HANDLER_SOURCE,
  createBridgeScript,
  createBridgeSecret,
  createDeliveryScript
} from '../src/bridge';
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';

const TOPPER_ORIGIN = 'https://app.topperpay.com';

const SECRET = 'secret';

const ORDER_PLACED = { name: 'orderPlaced', payload: { id: 'order' }, source: TOPPER_EVENT_SOURCE };

const ORDER_CONTINUE_BUTTON_CLICKED = {
  name: 'orderContinueButtonClicked',
  payload: { id: 'order' },
  source: TOPPER_EVENT_SOURCE
};

const HANDLER_REPLY = { name: 'resolveHandler', payload: { transactionId: 'tx1' }, source: TOPPER_HANDLER_SOURCE };

interface PageWindow {
  ReactNativeWebView?: { postMessage: (message: string) => void };
  leaked?: unknown;
  opener: { postMessage: (message: unknown, targetOrigin: string) => void } | null;
}

function loadPage(url = `${TOPPER_ORIGIN}/order`, { withNativeBridge = true } = {}) {
  const { window } = new JSDOM('', { runScripts: 'outside-only', url });
  const page = window as unknown as PageWindow;
  const nativePostMessage = vi.fn();
  const received: unknown[] = [];

  if (withNativeBridge) {
    page.ReactNativeWebView = { postMessage: nativePostMessage };
  }

  window.addEventListener('message', event => {
    received.push(event.data);
  });

  const runBridge = () => window.eval(createBridgeScript({ origin: TOPPER_ORIGIN, secret: SECRET }));
  const deliver = (documentId: string, message: unknown) =>
    window.eval(createDeliveryScript({ documentId, message, origin: TOPPER_ORIGIN }));
  const getEnvelopes = (): BridgeEnvelope[] => nativePostMessage.mock.calls.map(([data]) => JSON.parse(data));
  const getMessages = () => getEnvelopes().map(({ message }) => JSON.parse(message));
  const nextTask = () => new Promise(resolve => window.setTimeout(resolve, 0));

  runBridge();

  return { deliver, getEnvelopes, getMessages, nativePostMessage, nextTask, page, received, runBridge, window };
}

describe('bridge', () => {
  it('wraps messages posted to `window.opener` with the secret and the page id', () => {
    const { getEnvelopes, page } = loadPage();

    page.opener?.postMessage(ORDER_PLACED, '*');

    expect(getEnvelopes()).toEqual([
      { documentId: expect.any(String), message: JSON.stringify(ORDER_PLACED), secret: SECRET }
    ]);
  });

  it('wraps messages posted to `window.ReactNativeWebView` directly', () => {
    const { getEnvelopes, page } = loadPage();

    page.opener?.postMessage(ORDER_PLACED, '*');
    page.ReactNativeWebView?.postMessage(JSON.stringify(ORDER_CONTINUE_BUTTON_CLICKED));

    const [fromOpener, direct] = getEnvelopes();

    expect(direct).toEqual({
      documentId: fromOpener.documentId,
      message: JSON.stringify(ORDER_CONTINUE_BUTTON_CLICKED),
      secret: SECRET
    });
  });

  it.each([
    ['`window.ReactNativeWebView` and then `window.opener`', ['native', 'opener']],
    ['`window.opener` and then `window.ReactNativeWebView`', ['opener', 'native']]
  ])('forwards a message posted to %s once', (_name, targets) => {
    const { getMessages, page } = loadPage();

    targets.forEach(target => {
      if (target === 'native') {
        page.ReactNativeWebView?.postMessage(JSON.stringify(ORDER_PLACED));
      } else {
        page.opener?.postMessage(ORDER_PLACED, '*');
      }
    });

    expect(getMessages()).toEqual([ORDER_PLACED]);
  });

  it('forwards every message posted to both targets', () => {
    const { getMessages, page } = loadPage();

    [ORDER_PLACED, ORDER_CONTINUE_BUTTON_CLICKED, ORDER_PLACED].forEach(message => {
      page.ReactNativeWebView?.postMessage(JSON.stringify(message));
      page.opener?.postMessage(message, '*');
    });

    expect(getMessages()).toEqual([ORDER_PLACED, ORDER_CONTINUE_BUTTON_CLICKED, ORDER_PLACED]);
  });

  it('forwards a message posted to the same target twice', () => {
    const { getMessages, page } = loadPage();

    page.opener?.postMessage(ORDER_PLACED, '*');
    page.opener?.postMessage(ORDER_PLACED, '*');

    expect(getMessages()).toEqual([ORDER_PLACED, ORDER_PLACED]);
  });

  it('forwards a message the other target posted in an earlier task', async () => {
    const { getMessages, nextTask, page } = loadPage();

    page.opener?.postMessage(ORDER_PLACED, '*');
    await nextTask();
    page.ReactNativeWebView?.postMessage(JSON.stringify(ORDER_PLACED));

    expect(getMessages()).toEqual([ORDER_PLACED, ORDER_PLACED]);
  });

  it('replaces `window.ReactNativeWebView` when its `postMessage` cannot be wrapped', () => {
    const { window } = new JSDOM('', { runScripts: 'outside-only', url: TOPPER_ORIGIN });
    const page = window as unknown as PageWindow;
    const nativePostMessage = vi.fn();

    page.ReactNativeWebView = Object.defineProperty({} as { postMessage: () => void }, 'postMessage', {
      value: nativePostMessage
    });
    window.eval(createBridgeScript({ origin: TOPPER_ORIGIN, secret: SECRET }));
    page.ReactNativeWebView?.postMessage(JSON.stringify(ORDER_PLACED));

    expect(JSON.parse(nativePostMessage.mock.calls[0][0])).toMatchObject({
      message: JSON.stringify(ORDER_PLACED),
      secret: SECRET
    });
  });

  it('gives each page its own id', () => {
    const first = loadPage();
    const second = loadPage();

    first.page.opener?.postMessage(ORDER_PLACED, '*');
    second.page.opener?.postMessage(ORDER_PLACED, '*');

    expect(first.getEnvelopes()[0].documentId).not.toBe(second.getEnvelopes()[0].documentId);
  });

  it('delivers replies to the page that requested them', () => {
    const { deliver, getEnvelopes, page, received } = loadPage();

    page.opener?.postMessage(ORDER_PLACED, '*');
    deliver(getEnvelopes()[0].documentId, HANDLER_REPLY);

    expect(received).toEqual([HANDLER_REPLY]);
  });

  it('drops replies for another page', () => {
    const { deliver, received } = loadPage();

    deliver('previous-page', HANDLER_REPLY);

    expect(received).toEqual([]);
  });

  it('drops replies when the WebView shows a page from another origin', () => {
    const { deliver, page, received, window } = loadPage('https://payments.example.com/3ds');

    window.eval(`window.${BRIDGE_GLOBAL} = { deliver: function (id, message) { window.leaked = message; } };`);
    deliver('page', HANDLER_REPLY);

    expect(page.leaked).toBeUndefined();
    expect(received).toEqual([]);
  });

  it('only installs once when injected again', () => {
    const { getEnvelopes, page, runBridge } = loadPage();

    runBridge();
    page.opener?.postMessage(ORDER_PLACED, '*');

    expect(getEnvelopes()).toEqual([
      { documentId: expect.any(String), message: JSON.stringify(ORDER_PLACED), secret: SECRET }
    ]);
  });

  it('installs on the next injection when `window.ReactNativeWebView` is not ready yet', () => {
    const { page, runBridge } = loadPage(TOPPER_ORIGIN, { withNativeBridge: false });
    const nativePostMessage = vi.fn();

    expect(page.opener).toBeFalsy();

    page.ReactNativeWebView = { postMessage: nativePostMessage };
    runBridge();
    page.opener?.postMessage(ORDER_PLACED, '*');

    expect(nativePostMessage).toHaveBeenCalledOnce();
  });

  it('does not install on pages outside the Topper origin', () => {
    const { nativePostMessage, page } = loadPage('https://payments.example.com/3ds');

    expect(page.opener).toBeFalsy();
    expect(page.ReactNativeWebView?.postMessage).toBe(nativePostMessage);
  });

  it('creates a different secret every time', () => {
    expect(createBridgeSecret()).not.toBe(createBridgeSecret());
  });
});
