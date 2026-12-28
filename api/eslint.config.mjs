// @ts-check
import eslint from '@eslint/js';
import eslintPluginPrettierRecommended from 'eslint-plugin-prettier/recommended';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// Segunda red además de scripts/check-no-raw-sql.mjs (CLI-36): las variantes
// *Unsafe de Prisma reciben SQL crudo como string, no parametrizan.
// $queryRaw/$executeRaw (tagged templates) sí parametrizan y quedan permitidos.
const NO_RAW_SQL = {
  selector: "MemberExpression[property.name=/^\\$(query|execute)RawUnsafe$/]",
  message:
    'No uses $queryRawUnsafe/$executeRawUnsafe (SQL crudo, sin parametrizar). Usá $queryRaw/$executeRaw (tagged template).',
};

// Con `app.init()` supertest abre un puerto nuevo por pedido, y en la Mac del
// CI a veces contesta otro programa que ya lo usa en 127.0.0.1: un 404 o 403
// al azar. Con una sola dirección fija no pasa.
const E2E_FIXED_ADDRESS = {
  selector: "CallExpression[callee.object.name='app'][callee.property.name='init']",
  message:
    "En los e2e usa `await app.listen(0, '127.0.0.1')` en vez de `app.init()`: ver el comentario en eslint.config.mjs.",
};

export default tseslint.config(
  {
    ignores: ['eslint.config.mjs'],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  eslintPluginPrettierRecommended,
  {
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.jest,
      },
      sourceType: 'commonjs',
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-floating-promises': 'warn',
      '@typescript-eslint/no-unsafe-argument': 'warn',
      "prettier/prettier": ["error", { endOfLine: "auto" }],
      'no-restricted-syntax': ['error', NO_RAW_SQL],
    },
  },
  {
    files: ['test/**/*.e2e-spec.ts'],
    rules: {
      'no-restricted-syntax': ['error', NO_RAW_SQL, E2E_FIXED_ADDRESS],
    },
  },
);
