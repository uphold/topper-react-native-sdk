import { Config } from './interfaces';
import { Environments, Events, Urls } from './enums';
import { Platform } from 'react-native';

interface BuildUrlParams {
  bootstrapToken: string;
  events: Events[];
  handlers: string[];
}

export function buildUrl(config: Config, { bootstrapToken, events, handlers }: BuildUrlParams): string {
  const baseUrl = config.baseUrl ?? (config.environment === Environments.SANDBOX ? Urls.SANDBOX : Urls.PRODUCTION);
  const queryParams: { [key: string]: number | string | null | undefined } = {
    active_flow: config.active_flow,
    bt: bootstrapToken,
    events: events.join(','),
    handlers: handlers.join(','),
    initial_screen: config.initial_screen,
    is_android_webview: Platform.OS === 'android' ? 1 : undefined,
    is_ios_webview: Platform.OS === 'ios' ? 1 : undefined,
    locale: config.locale,
    theme: config.theme
  };
  const query = Object.keys(queryParams)
    .filter(key => queryParams[key])
    .map(key => `${encodeURIComponent(key)}=${encodeURIComponent(String(queryParams[key]))}`)
    .join('&');

  return `${baseUrl.replace(/\/+$/, '')}/?${query}`;
}
