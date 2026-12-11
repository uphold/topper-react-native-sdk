import {
  BridgeEnvelope,
  RESOLVE_HANDLER,
  TOPPER_EVENT_SOURCE,
  TOPPER_HANDLER_SOURCE,
  createBridgeScript,
  createBridgeSecret,
  createDeliveryScript
} from '../bridge';
import { Config, EventPayload } from '../interfaces';
import { EventHandler } from '../types/event-handler';
import { Events } from '../enums';
import { Handler } from '../types/handler';
import { InAppBrowser } from '../types/in-app-browser';
import { Linking, StyleProp, ViewStyle } from 'react-native';
import { WebView, WebViewMessageEvent, WebViewProps } from 'react-native-webview';
import { buildUrl } from '../build-url';
import { getOrigin } from '../get-origin';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const ORIGIN_WHITELIST = ['https://*', 'about:blank', 'about:srcdoc'];

const HTTP_ORIGIN_WHITELIST = [...ORIGIN_WHITELIST, 'http://*'];

type EventPropName =
  | 'onOrderContinueButtonClicked'
  | 'onOrderPlaced'
  | 'onOrderWalletSendButtonClicked'
  | 'onWidgetContinueButtonClicked';

const EVENT_PROP_BY_NAME: { [key in Events]?: EventPropName } = {
  [Events.ORDER_CONTINUE_BUTTON_CLICKED]: 'onOrderContinueButtonClicked',
  [Events.ORDER_PLACED]: 'onOrderPlaced',
  [Events.ORDER_WALLET_SEND_BUTTON_CLICKED]: 'onOrderWalletSendButtonClicked',
  [Events.WIDGET_CONTINUE_BUTTON_CLICKED]: 'onWidgetContinueButtonClicked'
};

interface TopperMessage {
  name: string;
  payload: unknown;
  source: string;
}

interface HandlerRequest {
  data?: unknown;
  documentId: string;
  handlerName: string;
  origin: string;
}

interface TopperWebViewProps {
  bootstrapToken?: string;
  bootstrapTokens?: string[];
  config?: Config;
  handlers?: { [handlerName: string]: Handler };
  inAppBrowser?: InAppBrowser;
  onEvent?: EventHandler;
  onOrderContinueButtonClicked?: EventHandler;
  onOrderPlaced?: EventHandler;
  onOrderWalletSendButtonClicked?: EventHandler;
  onWidgetContinueButtonClicked?: EventHandler;
  style?: StyleProp<ViewStyle>;
  webViewProps?: Partial<Omit<WebViewProps, 'onMessage' | 'source'>>;
}

type LiveProps = Pick<
  TopperWebViewProps,
  | 'handlers'
  | 'inAppBrowser'
  | 'onEvent'
  | 'onOrderContinueButtonClicked'
  | 'onOrderPlaced'
  | 'onOrderWalletSendButtonClicked'
  | 'onWidgetContinueButtonClicked'
>;

function parseJson<T>(data: unknown): Partial<T> | undefined {
  if (typeof data !== 'string') {
    return undefined;
  }

  try {
    const value = JSON.parse(data);

    return value && typeof value === 'object' ? value : undefined;
  } catch {
    return undefined;
  }
}

function logError(message: string, error: unknown) {
  // eslint-disable-next-line no-console
  console.error(`[@uphold/topper-react-native-sdk] ${message}`, error);
}

function toErrorPayload(error: unknown) {
  return {
    error: {
      message: error instanceof Error ? error.message : String(error),
      name: error instanceof Error ? error.name : 'Error'
    }
  };
}

/**
 * @param eventHandler - Event handler.
 * @param event - Event.
 */
async function callEventHandler(eventHandler: EventHandler | undefined, event: EventPayload) {
  try {
    await eventHandler?.(event);
  } catch (error) {
    logError('An event handler failed:', error);
  }
}

function mergeScripts(sdkScript: string, appScript?: string) {
  return appScript ? `${sdkScript}\n${appScript}` : sdkScript;
}

function TopperWebView({
  bootstrapToken,
  bootstrapTokens,
  config,
  handlers,
  inAppBrowser,
  onEvent,
  onOrderContinueButtonClicked,
  onOrderPlaced,
  onOrderWalletSendButtonClicked,
  onWidgetContinueButtonClicked,
  style,
  webViewProps
}: TopperWebViewProps) {
  const webViewRef = useRef<WebView | null>(null);
  const [secret] = useState(createBridgeSecret);

  const propsRef = useRef<LiveProps>({
    handlers,
    inAppBrowser,
    onEvent,
    onOrderContinueButtonClicked,
    onOrderPlaced,
    onOrderWalletSendButtonClicked,
    onWidgetContinueButtonClicked
  });

  useEffect(() => {
    propsRef.current = {
      handlers,
      inAppBrowser,
      onEvent,
      onOrderContinueButtonClicked,
      onOrderPlaced,
      onOrderWalletSendButtonClicked,
      onWidgetContinueButtonClicked
    };
  });

  const bootstrapTokenParam = bootstrapTokens?.join(';') ?? bootstrapToken;

  const url = useMemo(() => {
    if (!bootstrapTokenParam) {
      return undefined;
    }

    const events = [
      onEvent && Events.ALL,
      onOrderContinueButtonClicked && Events.ORDER_CONTINUE_BUTTON_CLICKED,
      onOrderPlaced && Events.ORDER_PLACED,
      onOrderWalletSendButtonClicked && Events.ORDER_WALLET_SEND_BUTTON_CLICKED,
      onWidgetContinueButtonClicked && Events.WIDGET_CONTINUE_BUTTON_CLICKED
    ].filter(Boolean) as Events[];

    return buildUrl(config ?? {}, {
      bootstrapToken: bootstrapTokenParam,
      events,
      handlers: handlers ? Object.keys(handlers) : []
    });
  }, [bootstrapTokenParam]);

  const topperOrigin = getOrigin(url);

  const resolveHandler = useCallback(async ({ data, documentId, handlerName, origin }: HandlerRequest) => {
    const reply = (payload: unknown) =>
      webViewRef.current?.injectJavaScript(
        createDeliveryScript({
          documentId,
          message: { name: RESOLVE_HANDLER, payload, source: TOPPER_HANDLER_SOURCE },
          origin
        })
      );
    const handler = propsRef.current.handlers?.[handlerName];

    if (!handler) {
      reply(toErrorPayload(new Error(`Handler "${handlerName}" is not registered.`)));

      return;
    }

    let result: unknown;

    try {
      result = await handler(data);
    } catch (error) {
      reply(toErrorPayload(error));

      return;
    }

    if (!result) {
      const error = new Error(`Handler "${handlerName}" did not return a result.`);

      logError('A handler did not return a result:', error);
      reply(toErrorPayload(error));

      return;
    }

    try {
      reply(result);
    } catch (error) {
      logError(`The result of handler "${handlerName}" can't be sent to Topper:`, error);
      reply(toErrorPayload(new Error(`The result of handler "${handlerName}" can't be sent to Topper.`)));
    }
  }, []);

  const onMessage = useCallback(
    async (event: WebViewMessageEvent) => {
      if (!topperOrigin || getOrigin(event.nativeEvent.url) !== topperOrigin) {
        return;
      }

      const envelope = parseJson<BridgeEnvelope>(event.nativeEvent.data);

      if (!envelope || envelope.secret !== secret || typeof envelope.documentId !== 'string') {
        return;
      }

      const message = parseJson<TopperMessage>(envelope.message);

      if (message?.source === TOPPER_EVENT_SOURCE && typeof message.name === 'string') {
        const propName = EVENT_PROP_BY_NAME[message.name as Events];

        callEventHandler(propsRef.current.onEvent, { data: message.payload, name: message.name });

        if (propName) {
          callEventHandler(propsRef.current[propName], { data: message.payload });
        }
      }

      if (message?.source === TOPPER_HANDLER_SOURCE && message.name === RESOLVE_HANDLER && message.payload) {
        const { data, handlerName } = message.payload as { data?: unknown; handlerName: string };

        await resolveHandler({ data, documentId: envelope.documentId, handlerName, origin: topperOrigin });
      }
    },
    [resolveHandler, secret, topperOrigin]
  );

  const onOpenWindow = useCallback(async (event: { nativeEvent: { targetUrl: string } }) => {
    const { targetUrl } = event.nativeEvent;

    if (!targetUrl) {
      return;
    }

    try {
      const { inAppBrowser: browser } = propsRef.current;

      if (browser) {
        await browser.open(targetUrl);
      } else {
        await Linking.openURL(targetUrl);
      }
      // eslint-disable-next-line no-empty
    } catch {}
  }, []);

  if (!url || !topperOrigin) {
    return null;
  }

  const {
    injectedJavaScript: appInjectedJavaScript,
    injectedJavaScriptBeforeContentLoaded: appInjectedJavaScriptBeforeContentLoaded,
    ...restWebViewProps
  } = webViewProps ?? {};

  const bridgeScript = createBridgeScript({ origin: topperOrigin, secret });

  return (
    <WebView
      ref={webViewRef}
      source={{ uri: url }}
      originWhitelist={topperOrigin.startsWith('http://') ? HTTP_ORIGIN_WHITELIST : ORIGIN_WHITELIST}
      setSupportMultipleWindows
      onOpenWindow={onOpenWindow}
      {...restWebViewProps}
      injectedJavaScript={mergeScripts(bridgeScript, appInjectedJavaScript)}
      injectedJavaScriptBeforeContentLoaded={mergeScripts(bridgeScript, appInjectedJavaScriptBeforeContentLoaded)}
      onMessage={onMessage}
      style={style}
    />
  );
}

export { TopperWebView };
export type { TopperWebViewProps };
