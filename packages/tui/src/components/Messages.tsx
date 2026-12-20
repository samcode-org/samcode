/**
 * Finished items (rendered once into `<Static>`) and the live assistant message ([S11] §1). Plain
 * Replies are rendered as Markdown (Task 4.4) behind the brand star.
 */
import { Box, Text, useWindowSize } from 'ink';
import type { AuthState } from '../state/auth-state.js';
import type { DoneItem, LiveMessage, NoteTone } from '../state/reducer.js';
import { fitRows } from '../state/stream-split.js';
import { useTheme } from '../theme/context.js';
import type { TokenName } from '../theme/tokens.js';
import { diffModeFor } from './DiffView.js';
import { Markdown } from './markdown/Markdown.js';
import { ToolCard } from './ToolCard.js';
import { Welcome, type WelcomeInfo } from './Welcome.js';

const TONE: Record<NoteTone, TokenName> = {
  info: 'textMuted',
  success: 'success',
  warning: 'warning',
  error: 'danger',
};

/**
 * An assistant reply: `■` (brand green) then the Markdown, indented under it. `cont`: a later paragraph of the
 * same reply (indented, no `■`). `live`: still streaming, so only the tail that fits in the window
 * is drawn (a live region taller than the window duplicates itself in the scrollback).
 */
export function AssistantText(props: { text: string; cont?: boolean; live?: boolean }) {
  const { theme, glyphs } = useTheme();
  const { columns, rows } = useWindowSize();
  const width = Math.max(20, (columns || 80) - 4);
  // Room left for the live text: the input box, status bar and margins take about 8 rows.
  const fit = props.live ? fitRows(props.text, Math.max(3, (rows || 24) - 8), width) : { text: props.text, cut: false };
  return (
    <Box flexDirection="row">
      <Text color={theme.color('primary')}>{props.cont ? '  ' : `${glyphs.brand} `}</Text>
      <Box flexDirection="column" width={width}>
        {fit.cut ? <Text color={theme.color('textSubtle')}>…</Text> : null}
        <Markdown text={fit.text} width={width} />
      </Box>
    </Box>
  );
}

export interface HeaderInfo {
  project: string;
  branch?: string;
  agent: string;
  width: number;
  welcome?: WelcomeInfo;
  login?: AuthState;
}

/** Top of the conversation: the welcome box with the session summary. */
export function Banner(props: { model?: string; cwd: string; header: HeaderInfo }) {
  const { welcome, ...h } = props.header;
  const info: WelcomeInfo = { ...welcome, ...(props.model && !welcome?.model ? { model: props.model } : {}) };
  return (
    <Welcome
      info={info}
      project={h.project}
      cwd={props.cwd}
      agent={h.agent}
      width={h.width}
      {...(h.branch ? { branch: h.branch } : {})}
      {...(h.login ? { login: h.login } : {})}
    />
  );
}

export function DoneItemView(props: { item: DoneItem; model?: string; cwd: string; header: HeaderInfo }) {
  const { theme, glyphs, diffStyle } = useTheme();
  const c = theme.color;
  const { item } = props;
  switch (item.kind) {
    case 'banner':
      return <Banner cwd={props.cwd} header={props.header} {...(props.model ? { model: props.model } : {})} />;
    case 'user':
      return (
        <Box marginTop={1}>
          <Text color={c('accent')}>{glyphs.user} </Text>
          <Text color={c('text')}>{item.text}</Text>
        </Box>
      );
    case 'text':
      return (
        <Box marginTop={1}>
          <AssistantText text={item.text} {...(item.cont ? { cont: true } : {})} />
        </Box>
      );
    case 'reasoning':
      return (
        <Box paddingLeft={2}>
          <Text color={c('textSubtle')}>
            {glyphs.collapsed} Thinking ({item.chars} chars)
          </Text>
        </Box>
      );
    case 'tool':
      return (
        <Box paddingLeft={2}>
          <ToolCard
            part={item.part}
            output={item.output}
            expanded={item.expanded ?? false}
            width={props.header.width - 2}
            // Thresholds are terminal columns; the App draws one column narrower.
            diffMode={diffModeFor(props.header.width + 1, diffStyle)}
          />
        </Box>
      );
    case 'note':
      return (
        <Box flexDirection="column" marginTop={1}>
          <Text color={c(TONE[item.tone])}>
            {item.tone === 'error' ? `${glyphs.toolFailed} ` : item.tone === 'success' ? `${glyphs.toolDone} ` : ''}
            {item.text}
          </Text>
          {item.hint ? <Text color={c('textMuted')}>{item.hint}</Text> : null}
        </Box>
      );
  }
}

export function LiveRegion(props: {
  live?: LiveMessage;
  busy: boolean;
  frame: string;
  width: number;
  /** The item just above is a tool card: no blank line, so cards read as one group ([S03] §6). */
  afterTool?: boolean;
}) {
  const { theme, diffStyle } = useTheme();
  const c = theme.color;
  const parts = props.live ? props.live.parts.slice(props.live.flushed) : [];
  if (parts.length === 0) {
    return props.busy ? (
      <Box paddingLeft={2} marginTop={1}>
        <Text color={c('primary')}>{props.frame} </Text>
        <Text color={c('textMuted')}>Thinking…</Text>
      </Box>
    ) : null;
  }
  return (
    <Box flexDirection="column" marginTop={props.afterTool && parts[0]?.kind === 'tool' ? 0 : 1}>
      {parts.map((p) =>
        p.kind === 'tool' ? (
          <Box key={p.callId} paddingLeft={2}>
            <ToolCard
              part={p.part}
              output={p.output}
              frame={props.frame}
              expanded={p.expanded ?? false}
              width={props.width - 2}
              diffMode={diffModeFor(props.width + 1, diffStyle)}
            />
          </Box>
        ) : p.kind === 'reasoning' ? (
          <Box key={`r${p.index}`} paddingLeft={2}>
            <Text color={c('textSubtle')}>{p.text.split('\n').slice(-3).join('\n')}</Text>
          </Box>
        ) : (
          <AssistantText
            key={`t${p.index}`}
            text={p.text.slice(p.committed ?? 0).replace(/^\s*\n/, '')}
            {...((p.committed ?? 0) > 0 ? { cont: true } : {})}
            live
          />
        ),
      )}
    </Box>
  );
}
