import { Environments, Flows, Handlers, InitialScreens, Locales, Themes } from '../src/enums';
import { Linking } from 'react-native';
import { Root, createRoot } from 'react-dom/client';
import { TOPPER_EVENT_SOURCE, TOPPER_HANDLER_SOURCE, createBridgeScript } from '../src/bridge';
import { TopperWebView, TopperWebViewProps } from '../src/components/TopperWebView';
import { WebViewMessageEvent, WebViewProps } from 'react-native-webview';
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type OpenWindowEvent = Parameters<NonNullable<WebViewProps['onOpenWindow']>>[0];

const webView = vi.hoisted(() => ({
  postMessage: vi.fn(),
  props: undefined as WebViewProps | undefined
}));

vi.mock('react-native', () => ({
  Linking: { openURL: vi.fn() },
  Platform: { OS: 'ios' }
}));

vi.mock('react-native-webview', async () => {
  const { useImperativeHandle } = await import('react');

  return {
    WebView: (props: WebViewProps & { ref?: React.Ref<unknown> }) => {
      webView.props = props;
      useImperativeHandle(props.ref, () => ({ postMessage: webView.postMessage }));

      return null;
    }
  };
});

const TOPPER_URL = 'https://app.topperpay.com';

const ORDER_PLACED = { name: 'orderPlaced', payload: { id: 'order' }, source: TOPPER_EVENT_SOURCE };

const SIGN_AND_BROADCAST_TRANSACTION = {
  name: 'resolveHandler',
  payload: { data: { order: 'order' }, handlerName: Handlers.SIGN_AND_BROADCAST_TRANSACTION },
  source: TOPPER_HANDLER_SOURCE
};

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;

function render(props: TopperWebViewProps) {
  act(() => {
    root.render(createElement(TopperWebView, props));
  });
}

async function sendMessage(message: unknown, url = `${TOPPER_URL}/order/review`) {
  const data = typeof message === 'string' ? message : JSON.stringify(message);

  await act(async () => {
    await webView.props?.onMessage?.({ nativeEvent: { data, url } } as WebViewMessageEvent);
  });
}

async function openWindow(targetUrl: string) {
  await act(async () => {
    await webView.props?.onOpenWindow?.({ nativeEvent: { targetUrl } } as OpenWindowEvent);
  });
}

function getReplies() {
  return webView.postMessage.mock.calls.map(([message]) => JSON.parse(message));
}

describe('TopperWebView', () => {
  beforeEach(() => {
    root = createRoot(document.createElement('div'));
    webView.props = undefined;
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  describe('url', () => {
    it('renders nothing until a bootstrap token is provided', () => {
      render({});

      expect(webView.props).toBeUndefined();

      render({ bootstrapToken: 'token' });

      expect(webView.props?.source).toEqual({ uri: `${TOPPER_URL}/?bt=token&is_ios_webview=1` });
    });

    it('builds the Topper url from the config, event props and handlers', () => {
      render({
        bootstrapToken: 'token',
        config: {
          active_flow: Flows.CRYPTO_ONRAMP,
          environment: Environments.SANDBOX,
          initial_screen: InitialScreens.AUTHENTICATION,
          locale: Locales.PT_BR,
          theme: Themes.DARK
        },
        handlers: { [Handlers.SIGN_AND_BROADCAST_TRANSACTION]: vi.fn() },
        onEvent: vi.fn(),
        onOrderContinueButtonClicked: vi.fn(),
        onOrderPlaced: vi.fn()
      });

      expect(webView.props?.source).toEqual({
        uri:
          'https://app.sandbox.topperpay.com/?active_flow=crypto_onramp&bt=token' +
          '&events=orderContinueButtonClicked%2CorderPlaced&handlers=signAndBroadcastTransaction' +
          '&initial_screen=authentication&is_ios_webview=1&locale=pt-BR&theme=dark'
      });
    });

    it('joins multiple bootstrap tokens', () => {
      render({ bootstrapTokens: ['first', 'second'] });

      expect(webView.props?.source).toEqual({ uri: `${TOPPER_URL}/?bt=first%3Bsecond&is_ios_webview=1` });
    });

    it('reloads Topper when the bootstrap token changes but not when the config changes', () => {
      render({ bootstrapToken: 'first' });
      render({ bootstrapToken: 'first', config: { theme: Themes.DARK } });

      expect(webView.props?.source).toEqual({ uri: `${TOPPER_URL}/?bt=first&is_ios_webview=1` });

      render({ bootstrapToken: 'second', config: { theme: Themes.DARK } });

      expect(webView.props?.source).toEqual({ uri: `${TOPPER_URL}/?bt=second&is_ios_webview=1&theme=dark` });
    });

    it('only allows plain `http` pages when Topper itself is served over `http`', () => {
      render({ bootstrapToken: 'token' });

      expect(webView.props?.originWhitelist).toEqual(['https://*', 'about:blank', 'about:srcdoc']);

      render({ bootstrapToken: 'local', config: { baseUrl: 'http://localhost:3000/' } });

      expect(webView.props?.source).toEqual({ uri: 'http://localhost:3000/?bt=local&is_ios_webview=1' });
      expect(webView.props?.originWhitelist).toContain('http://*');
    });
  });

  describe('events', () => {
    it('calls `onEvent` and the matching event prop', async () => {
      const onEvent = vi.fn();
      const onOrderPlaced = vi.fn();

      render({ bootstrapToken: 'token', onEvent, onOrderPlaced });
      await sendMessage(ORDER_PLACED);

      expect(onEvent).toHaveBeenCalledWith({ data: { id: 'order' }, name: 'orderPlaced' });
      expect(onOrderPlaced).toHaveBeenCalledWith({ data: { id: 'order' } });
    });

    it('ignores messages from other origins and malformed messages', async () => {
      const onEvent = vi.fn();

      render({ bootstrapToken: 'token', onEvent });
      await sendMessage(ORDER_PLACED, 'https://payments.example.com/3ds');
      await sendMessage('not json');

      expect(onEvent).not.toHaveBeenCalled();
    });

    it('keeps calling event props when one of them throws', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      const error = new Error('Boom');
      const onOrderPlaced = vi.fn();

      render({
        bootstrapToken: 'token',
        onEvent: () => {
          throw error;
        },
        onOrderPlaced
      });
      await sendMessage(ORDER_PLACED);

      expect(onOrderPlaced).toHaveBeenCalledOnce();
      expect(consoleError).toHaveBeenCalledWith(expect.any(String), error);
    });

    it('uses the latest event props without reloading Topper', async () => {
      const first = vi.fn();
      const second = vi.fn();

      render({ bootstrapToken: 'token', onOrderPlaced: first });
      render({ bootstrapToken: 'token', onOrderPlaced: second });
      await sendMessage(ORDER_PLACED);

      expect(first).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledOnce();
    });
  });

  describe('handlers', () => {
    it('replies with the handler result', async () => {
      const handler = vi.fn().mockResolvedValue({ transactionId: 'tx1' });

      render({ bootstrapToken: 'token', handlers: { [Handlers.SIGN_AND_BROADCAST_TRANSACTION]: handler } });
      await sendMessage(SIGN_AND_BROADCAST_TRANSACTION);

      expect(handler).toHaveBeenCalledWith({ order: 'order' });
      expect(getReplies()).toEqual([
        { name: 'resolveHandler', payload: { transactionId: 'tx1' }, source: TOPPER_HANDLER_SOURCE }
      ]);
    });

    it('replies with an error when the handler throws', async () => {
      const handler = vi.fn().mockRejectedValue(new TypeError('Wallet is locked'));

      render({ bootstrapToken: 'token', handlers: { [Handlers.SIGN_AND_BROADCAST_TRANSACTION]: handler } });
      await sendMessage(SIGN_AND_BROADCAST_TRANSACTION);

      expect(getReplies()).toEqual([
        {
          name: 'resolveHandler',
          payload: { error: { message: 'Wallet is locked', name: 'TypeError' } },
          source: TOPPER_HANDLER_SOURCE
        }
      ]);
    });

    it('replies with an error when the handler is not registered', async () => {
      render({ bootstrapToken: 'token' });
      await sendMessage(SIGN_AND_BROADCAST_TRANSACTION);

      expect(getReplies()).toEqual([
        {
          name: 'resolveHandler',
          payload: { error: { message: 'Handler "signAndBroadcastTransaction" is not registered.', name: 'Error' } },
          source: TOPPER_HANDLER_SOURCE
        }
      ]);
    });

    it('uses the latest handler implementation', async () => {
      const first = vi.fn();
      const second = vi.fn().mockResolvedValue({ transactionId: 'tx2' });

      render({ bootstrapToken: 'token', handlers: { [Handlers.SIGN_AND_BROADCAST_TRANSACTION]: first } });
      render({ bootstrapToken: 'token', handlers: { [Handlers.SIGN_AND_BROADCAST_TRANSACTION]: second } });
      await sendMessage(SIGN_AND_BROADCAST_TRANSACTION);

      expect(first).not.toHaveBeenCalled();
      expect(getReplies()).toEqual([
        { name: 'resolveHandler', payload: { transactionId: 'tx2' }, source: TOPPER_HANDLER_SOURCE }
      ]);
    });
  });

  describe('webview', () => {
    it('injects the bridge before and after the page loads, followed by the app scripts', () => {
      const bridgeScript = createBridgeScript(TOPPER_URL);

      render({
        bootstrapToken: 'token',
        webViewProps: { injectedJavaScript: 'app();', injectedJavaScriptBeforeContentLoaded: 'early();' }
      });

      expect(webView.props?.injectedJavaScript).toBe(`${bridgeScript}\napp();`);
      expect(webView.props?.injectedJavaScriptBeforeContentLoaded).toBe(`${bridgeScript}\nearly();`);
    });

    it('opens new windows in the in-app browser when provided, otherwise in the system browser', async () => {
      const open = vi.fn();

      render({ bootstrapToken: 'token', inAppBrowser: { open } });
      await openWindow('https://pay.google.com');

      expect(open).toHaveBeenCalledWith('https://pay.google.com');
      expect(Linking.openURL).not.toHaveBeenCalled();

      render({ bootstrapToken: 'token' });
      await openWindow('https://pay.google.com');

      expect(Linking.openURL).toHaveBeenCalledWith('https://pay.google.com');
    });
  });
});
