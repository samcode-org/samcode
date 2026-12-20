/**
 * `{■} samcode · <project> · ⎇ <branch> ●` + agent badge ([S03] §6 `Header`, [S11] §2); `●` marks
 * uncommitted changes. The inline shell shows the same facts in the welcome box (D38).
 */
import { Box, Text } from 'ink';
import { useTheme } from '../theme/context.js';

export function Header(props: { project: string; branch?: string; dirty?: boolean; agent: string; width: number }) {
  const { theme, glyphs } = useTheme();
  const c = theme.color;
  const badge = ` ${props.agent.toUpperCase()} `;
  return (
    <Box flexDirection="column" width={props.width}>
      <Box justifyContent="space-between">
        <Text>
          <Text color={c('primary')} bold>
            {glyphs.logo} samcode
          </Text>
          <Text color={c('textMuted')}>
            {' · '}
            {props.project}
            {props.branch ? ` · ${glyphs.brand === '*' ? '' : '⎇ '}${props.branch}${props.dirty ? ' ●' : ''}` : ''}
          </Text>
        </Text>
        <Text color={c('agent.build')} bold inverse>
          {badge}
        </Text>
      </Box>
      <Text color={c('border')}>{glyphs.separator.repeat(Math.max(0, props.width))}</Text>
    </Box>
  );
}
