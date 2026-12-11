import { createJavaScriptConfig, createTypeScriptConfig, vitest } from 'eslint-config-uphold/configs';
import { defineConfig } from 'eslint/config';

const tsConfig = await createTypeScriptConfig();

export default defineConfig([
  {
    ignores: ['dist/**']
  },
  ...createJavaScriptConfig(),
  ...tsConfig,
  {
    extends: [vitest],
    files: ['test/**']
  },
  {
    rules: {
      'n/no-process-env': 'off',
      'n/no-process-exit': 'off',
      'n/no-restricted-import': 'off',
      'n/no-restricted-require': 'off',
      'n/no-sync': 'off',
      'sql-template/no-unsafe-query': 'off'
    }
  }
]);
