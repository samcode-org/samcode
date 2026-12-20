/**
 * Welcome box at the top of the conversation (owner request, 2026-12-14): the SamCode logo ([S03] §1),
 * tagline and version, then the session summary: model, provider, reasoning effort, agent and
 * project. The logo follows the brand guide: the `{ ■ }` symbol in brand green and the `SamCode`
 * wordmark in the text colour, never amber. Narrow terminals and `--plain` get the one-line logo
 * `{■} samcode` instead of the block letters.
 */
import { Box, Text } from 'ink';
import { t } from '../i18n/en.js';
import type { AuthState } from '../state/auth-state.js';
import { useTheme } from '../theme/context.js';
import { logo } from './wordmark.js';

export interface WelcomeInfo {
  version?: string;
  /** `provider/model-id`. */
  model?: string;
  /** Display name from the catalogue ("DeepSeek V4 Flash"). */
  modelName?: string;
  /** Provider display name ("OpenRouter"). */
  provider?: string;
  /** Reasoning effort from config, if set. */
  effort?: string;
}

export function Welcome(props: {
  info: WelcomeInfo;
  project: string;
  branch?: string;
  cwd: string;
  agent: string;
  width: number;
  login?: AuthState;
}) {
  const { theme, glyphs, plain } = useTheme();
  const c = theme.color;
  const { info } = props;
  const ascii = glyphs.brand === '*';
  const mark = logo(ascii);
  // Border (2) + padding (4).
  const big = !plain && props.width - 6 >= mark.width;
  const modelId = info.model ? info.model.split('/').slice(1).join('/') || info.model : undefined;
  const rows: [string, string, string?][] = [
    [
      t('welcome.model'),
      info.modelName ?? modelId ?? t('status.noModel'),
      info.model && info.modelName ? info.model : undefined,
    ],
    [t('welcome.provider'), info.provider ?? (info.model?.split('/')[0] || '—')],
    [t('welcome.effort'), info.effort ?? t('welcome.effortDefault')],
    [t('welcome.agent'), props.agent],
    [t('welcome.project'), `${props.project}${props.branch ? ` · ${props.branch}` : ''}`, props.cwd],
  ];
  const login = props.login;
  if (login) {
    rows.push([
      t('welcome.login'),
      login.kind === 'ok'
        ? login.providers.join(', ')
        : login.kind === 'none'
          ? t('welcome.loginNone')
          : t('welcome.loginMissing', { provider: login.provider }),
    ]);
  }
  const loginWarn = login !== undefined && login.kind !== 'ok';
  const labelWidth = Math.max(...rows.map((r) => r[0].length)) + 2;
  return (
    <Box
      flexDirection="column"
      borderStyle={plain ? undefined : 'round'}
      borderColor={c('primary')}
      paddingX={2}
      paddingY={plain ? 0 : 1}
      width={props.width}
      marginBottom={1}
    >
      {big ? (
        <Box flexDirection="column">
          {mark.symbol.map((row, i) => (
            <Text key={`l${row}${mark.word[i]}`} wrap="truncate-end" bold>
              <Text color={c('primary')}>{row}</Text>
              {' '.repeat(mark.gap)}
              <Text color={c('text')}>{mark.word[i]}</Text>
            </Text>
          ))}
        </Box>
      ) : null}
      <Box justifyContent="space-between" marginTop={big ? 1 : 0}>
        <Text>
          {big ? null : (
            <Text color={c('primary')} bold>
              {glyphs.logo} samcode{' '}
            </Text>
          )}
          <Text color={c('textMuted')}>{t('app.tagline')}</Text>
        </Text>
        {info.version ? <Text color={c('textSubtle')}>v{info.version}</Text> : null}
      </Box>
      <Box flexDirection="column" marginTop={1}>
        {rows.map(([label, value, extra]) => (
          <Text key={label} wrap="truncate-end">
            <Text color={c('textMuted')}>{label.padEnd(labelWidth)}</Text>
            <Text color={loginWarn && label === t('welcome.login') ? c('warning') : c('text')} bold>
              {value}
            </Text>
            {extra ? <Text color={c('textSubtle')}> {extra}</Text> : null}
          </Text>
        ))}
      </Box>
      <Box marginTop={1}>
        <Text color={c('textSubtle')}>{t('welcome.hints')}</Text>
      </Box>
    </Box>
  );
}
