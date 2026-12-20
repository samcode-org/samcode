/**
 * Bottom line ([S03] §6 `StatusBar`, [S11] §2, [S04] S6.6 AC1 and S5.3 AC3): agent · model and mode
 * badge on the left, context meter `▰▰▰▱▱ 61%`, tokens ↑↓ and the estimated cost in the middle, key
 * hints on the right. Narrow terminals: < 100 columns drop the tokens, < 80 shorten the model.
 */
import type { CostTotals } from '@samcode-code/core';
import { Box, Text } from 'ink';
import { t } from '../i18n/en.js';
import { useTheme } from '../theme/context.js';
import { TOKEN_NAMES, type TokenName } from '../theme/tokens.js';

export type PermissionModeName = 'default' | 'acceptEdits' | 'plan' | 'auto';

export function formatUsd(v: number): string {
  return v === 0 || v >= 0.01 ? v.toFixed(2) : v.toFixed(4);
}

/** `950`, `1.5k`, `18k`, `1.2M`. */
export function formatTokens(n: number): string {
  if (n < 1000) return String(Math.round(n));
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, '')}k`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
}

/** `▰▰▰▱▱▱▱▱` for a fraction (ASCII `###-----`). */
export function meter(fraction: number, cells: number, ascii: boolean): string {
  const on = Math.max(0, Math.min(cells, Math.round(fraction * cells)));
  return (ascii ? '#' : '▰').repeat(on) + (ascii ? '-' : '▱').repeat(cells - on);
}

/** Mode badges: YOLO red, PLAN blue, EDITS (acceptEdits) amber; nothing for the default mode. */
export function modeBadge(
  mode: PermissionModeName | undefined,
  agent: string,
): { text: string; token: TokenName } | undefined {
  if (mode === 'auto') return { text: 'YOLO', token: 'danger' };
  if (mode === 'plan' || agent === 'plan') return { text: 'PLAN', token: 'agent.plan' };
  if (mode === 'acceptEdits') return { text: 'EDITS', token: 'warning' };
  return undefined;
}

/** Context window in use: tokens of the last request against the model's window. */
export interface ContextUse {
  used: number;
  window: number;
}

function agentToken(agent: string): TokenName {
  const name = `agent.${agent}`;
  return (TOKEN_NAMES as readonly string[]).includes(name) ? (name as TokenName) : 'agent.build';
}

export function StatusBar(props: {
  agent: string;
  model?: string;
  cost?: CostTotals;
  width: number;
  mode?: PermissionModeName;
  context?: ContextUse;
  note?: string;
  /** No provider SamCode can call: shown instead of the send hint, in the warning colour. */
  loginNeeded?: boolean;
  showCost?: boolean;
  showTokens?: boolean;
}) {
  const { theme, glyphs } = useTheme();
  const c = theme.color;
  const ascii = glyphs.brand === '*';
  const model = props.model ?? t('status.noModel');
  const shortModel = props.width < 80 ? (model.split('/').at(-1) ?? model) : model;
  const badge = modeBadge(props.mode, props.agent);
  const ctx = props.context && props.context.window > 0 ? props.context : undefined;
  const pct = ctx ? Math.min(100, Math.round((ctx.used / ctx.window) * 100)) : undefined;
  const ctxColor =
    pct === undefined ? c('textMuted') : pct >= 90 ? c('danger') : pct >= 70 ? c('warning') : c('textMuted');
  const cost = props.cost;
  const showTokens = (props.showTokens ?? true) && props.width >= 100 && cost !== undefined;
  const showCost = (props.showCost ?? true) && cost !== undefined;
  const cells = props.width >= 120 ? 8 : 5;
  return (
    <Box width={props.width} justifyContent="space-between">
      <Text wrap="truncate">
        <Text color={c(agentToken(props.agent))}> {props.agent}</Text>
        <Text color={c('textMuted')}> · {shortModel}</Text>
        {badge ? (
          <Text>
            {' '}
            <Text color={c(badge.token)} bold inverse>
              {` ${badge.text} `}
            </Text>
          </Text>
        ) : null}
        {pct !== undefined ? <Text color={ctxColor}>{`  ${meter(pct / 100, cells, ascii)} ${pct}%`}</Text> : null}
        {showTokens && cost ? (
          <Text color={c('textMuted')}>{`  ↑${formatTokens(cost.input)} ↓${formatTokens(cost.output)}`}</Text>
        ) : null}
        {showCost && cost ? (
          <Text color={c('textMuted')}>{`  ${t('status.cost', { cost: `$${formatUsd(cost.costUsd)}` })}`}</Text>
        ) : null}
      </Text>
      {props.loginNeeded && props.note === undefined ? (
        <Text color={c('warning')} wrap="truncate">
          {t('status.notLoggedIn')}{' '}
        </Text>
      ) : (
        <Text color={c('textSubtle')} wrap="truncate">
          {props.note ?? (props.width >= 80 ? t('status.send') : '')}{' '}
        </Text>
      )}
    </Box>
  );
}
