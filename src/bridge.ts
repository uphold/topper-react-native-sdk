export const BRIDGE_GLOBAL = '__topperReactNativeBridge';
export const RESOLVE_HANDLER = 'resolveHandler';
export const TOPPER_EVENT_SOURCE = '@topper-web-sdk-event';
export const TOPPER_HANDLER_SOURCE = '@topper-web-sdk-handler';

export interface BridgeEnvelope {
  documentId: string;
  message: string;
  secret: string;
}

interface BridgeScriptParams {
  origin: string;
  secret: string;
}

interface DeliveryScriptParams {
  documentId: string;
  message: unknown;
  origin: string;
}

/**
 * @param value - The value to serialize.
 * @returns The JavaScript literal.
 */
function toScriptLiteral(value: unknown) {
  return JSON.stringify(value, (_key, item) => (typeof item === 'bigint' ? String(item) : item))
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * @returns The secret.
 */
export function createBridgeSecret(): string {
  const { crypto } = globalThis as { crypto?: { getRandomValues?: (values: Uint32Array) => Uint32Array } };
  const values = new Uint32Array(4);

  if (crypto?.getRandomValues) {
    crypto.getRandomValues(values);
  } else {
    values.forEach((_value, index) => {
      values[index] = Math.floor(Math.random() * 2 ** 32);
    });
  }

  return Array.from(values, value => value.toString(36)).join('');
}

/**
 * @param params - Bridge params.
 * @param params.origin - Origin of the Topper URL loaded in the WebView.
 * @param params.secret - Secret that authenticates the messages sent by the bridge.
 * @returns The script to inject into the WebView.
 */
export function createBridgeScript({ origin, secret }: BridgeScriptParams): string {
  return `
(function () {
  var nativeBridge = window.ReactNativeWebView;

  if (window.location.origin !== ${toScriptLiteral(origin)} || window.${BRIDGE_GLOBAL} || !nativeBridge) { return; }

  var documentId = Math.random().toString(36).slice(2) + Date.now().toString(36);
  var nativePostMessage = nativeBridge.postMessage;
  var sentMessages = [];

  function send(target, message) {
    var data = typeof message === 'string' ? message : JSON.stringify(message);
    var isCopy = sentMessages.some(function (sent) { return sent.target !== target && sent.data === data; });

    if (isCopy) { return; }

    if (!sentMessages.length) {
      setTimeout(function () { sentMessages = []; }, 0);
    }

    sentMessages.push({ data: data, target: target });
    nativePostMessage.call(nativeBridge, JSON.stringify({
      documentId: documentId,
      message: data,
      secret: ${toScriptLiteral(secret)}
    }));
  }

  function postMessage(message) { send('native', message); }

  function postMessageFromOpener(message) { send('opener', message); }

  function deliver(targetDocumentId, message) {
    if (targetDocumentId === documentId) {
      window.dispatchEvent(new MessageEvent('message', { data: message }));
    }
  }

  Object.defineProperty(window, ${toScriptLiteral(BRIDGE_GLOBAL)}, { value: Object.freeze({ deliver: deliver }) });

  try {
    nativeBridge.postMessage = postMessage;
  } catch (error) {}

  if (window.ReactNativeWebView.postMessage !== postMessage) {
    try {
      window.ReactNativeWebView = { injectedObjectJson: nativeBridge.injectedObjectJson, postMessage: postMessage };
    } catch (error) {}
  }

  if (!window.opener) {
    try {
      window.opener = { postMessage: postMessageFromOpener };
    } catch (error) {}
  }
})();
true;
`;
}

/**
 * @param params - Delivery params.
 * @param params.documentId - Id of the Topper page that requested the message.
 * @param params.message - Message to deliver.
 * @param params.origin - Origin of the Topper URL loaded in the WebView.
 * @returns The script to inject into the WebView.
 */
export function createDeliveryScript({ documentId, message, origin }: DeliveryScriptParams): string {
  return `
(function () {
  if (window.location.origin !== ${toScriptLiteral(origin)} || !window.${BRIDGE_GLOBAL}) { return; }

  window.${BRIDGE_GLOBAL}.deliver(${toScriptLiteral(documentId)}, ${toScriptLiteral(message)});
})();
true;
`;
}
