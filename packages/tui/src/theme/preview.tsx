/**
 * A small sample screen painted with the current theme: used by theme snapshot tests ([S04] S7.1 AC1)
 * and as the live preview in the theme picker (Task 4.7). Uses tokens only.
 */
import { Box, Text } from 'ink';
import { useTheme } from './context.js';

export function ThemePreview(props: { width: number; height?: number }) {
  const { theme, glyphs } = useTheme();
  const c = theme.color;
  const rule = glyphs.separator.repeat(Math.max(0, props.width - 2));
  return (
    <Box flexDirection="column" width={props.width} {...(props.height ? { height: props.height } : {})}>
      <Text>
        <Text color={c('primary')} bold>
          {glyphs.logo} samcode
        </Text>
        <Text color={c('textMuted')}> · demo · main </Text>
        <Text color={c('agent.build')} inverse={theme.mono}>
          {' build '}
        </Text>
      </Text>
      <Text color={c('border')}>{rule}</Text>
      <Text>
        <Text color={c('accent')}>{glyphs.user} </Text>
        <Text color={c('text')}>Rename the helper and add a test</Text>
      </Text>
      <Text color={c('md.heading')} bold>
        ## Plan
      </Text>
      <Text>
        <Text color={c('md.listMarker')}>- </Text>
        <Text color={c('text')}>Update </Text>
        <Text color={c('md.code')} backgroundColor={c('md.codeBg')}>
          {' src/util.ts '}
        </Text>
        <Text color={c('text')}> and see </Text>
        <Text color={c('md.link')} underline>
          the docs
        </Text>
      </Text>
      <Text>
        <Text color={c('tool.edit')}>{glyphs.toolDone} </Text>
        <Text color={c('text')}>edit src/util.ts </Text>
        <Text color={c('textMuted')}>(+1 −1)</Text>
      </Text>
      <Text>
        <Text color={c('diffLineNo')}> 12 </Text>
        <Text color={c('diffDel')} backgroundColor={c('diffDelBg')}>
          - export function oldName() {'{'}
        </Text>
      </Text>
      <Text>
        <Text color={c('diffLineNo')}> 12 </Text>
        <Text color={c('diffAdd')} backgroundColor={c('diffAddBg')}>
          + export function newName() {'{'}
        </Text>
      </Text>
      <Text>
        <Text color={c('syntax.keyword')}>const</Text>
        <Text color={c('syntax.variable')}> n </Text>
        <Text color={c('syntax.operator')}>= </Text>
        <Text color={c('syntax.number')}>42</Text>
        <Text color={c('syntax.punctuation')}>; </Text>
        <Text color={c('syntax.comment')}>{'// answer'}</Text>
      </Text>
      <Text>
        <Text color={c('warning')}>{glyphs.permission} Allow bash?</Text>
        <Text color={c('textMuted')}> npm test</Text>
      </Text>
      <Text>
        <Text color={c('success')}>{glyphs.toolDone} passed</Text>
        <Text color={c('textSubtle')}> · </Text>
        <Text color={c('danger')}>{glyphs.toolFailed} 0 failed</Text>
        <Text color={c('textSubtle')}> · </Text>
        <Text color={c('info')}>info</Text>
      </Text>
      <Text color={c('border')}>{rule}</Text>
      <Text color={c('textMuted')}>build · anthropic/claude-sonnet-5-5 · ▰▰▰▱▱ 61% · $0.04</Text>
    </Box>
  );
}
