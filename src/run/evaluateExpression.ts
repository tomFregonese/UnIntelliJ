import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { oneLine, remember, ValueNode, visibleRows } from './evaluateLogic';

const HISTORY_KEY = 'unintellij.evaluate.history';
/** Fields read at once: a list of a million elements must not freeze the popup. */
const MAX_FIELDS = 200;
const COPY: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('copy'), tooltip: t('Copy Value') };

type Item = vscode.QuickPickItem & { node?: ValueNode; expression?: string };

interface Variable {
  name: string;
  value: string;
  type?: string;
  variablesReference: number;
}

/** IntelliJ's Evaluate Expression (Alt+F8): the result opens like a tree, under the expression. */
export function registerEvaluateExpression(state: vscode.Memento): vscode.Disposable {
  return vscode.commands.registerCommand('unintellij.evaluateExpression', async () => {
    const session = vscode.debug.activeDebugSession;
    if (!session) {
      void vscode.window.showInformationMessage(t('Start a debug session and stop at a breakpoint first.'));
      return;
    }
    show(session, state, selectedExpression());
  });
}

function selectedExpression(): string {
  const editor = vscode.window.activeTextEditor;
  return editor ? oneLine(editor.document.getText(editor.selection)).trim() : '';
}

function show(session: vscode.DebugSession, state: vscode.Memento, initial: string): void {
  const pick = vscode.window.createQuickPick<Item>();
  pick.title = t('Evaluate Expression');
  pick.placeholder = t('Expression, then Enter');
  pick.value = initial;
  // Not in the public API: keeps the rows in the order of the debugger.
  (pick as unknown as { sortByLabel: boolean }).sortByLabel = false;
  let result: ValueNode | undefined;

  const showHistory = () => {
    result = undefined;
    const history = state.get<string[]>(HISTORY_KEY, []);
    pick.items = pick.value ? [] : history.map((expression) => ({ label: expression, iconPath: new vscode.ThemeIcon('history'), expression }));
  };
  const showResult = (active?: ValueNode) => {
    pick.items = result ? visibleRows(result).map(({ node, depth }) => toItem(node, depth)) : [];
    pick.activeItems = pick.items.filter((item) => item.node === (active ?? result));
  };
  const evaluate = async (expression: string) => {
    pick.busy = true;
    try {
      const frame = vscode.debug.activeStackItem;
      const answer = (await session.customRequest('evaluate', {
        expression,
        context: 'repl',
        ...(frame instanceof vscode.DebugStackFrame && frame.session.id === session.id ? { frameId: frame.frameId } : {}),
      })) as { result: string; type?: string; variablesReference: number };
      result = { value: answer.result, type: answer.type, reference: answer.variablesReference };
      await state.update(HISTORY_KEY, remember(state.get<string[]>(HISTORY_KEY, []), expression));
      if (result.reference) {
        await toggle(session, result);
      }
      showResult();
    } catch (error) {
      result = undefined;
      pick.items = [{ label: `$(error) ${oneLine(error instanceof Error ? error.message : String(error))}`, alwaysShow: true }];
    } finally {
      pick.busy = false;
    }
  };

  const subscriptions = [
    pick,
    pick.onDidChangeValue(showHistory),
    pick.onDidAccept(async () => {
      // The last row chosen stays selected after the rows are replaced: it counts only while it is there.
      const item = pick.items.find((i) => i === pick.selectedItems[0]);
      if (item?.expression) {
        pick.value = item.expression;
      } else if (item?.node) {
        if (item.node.reference) {
          await toggle(session, item.node);
          showResult(item.node);
        }
        return;
      }
      if (pick.value.trim()) {
        await evaluate(pick.value.trim());
      }
    }),
    pick.onDidTriggerItemButton(({ item }) => item.node && vscode.env.clipboard.writeText(item.node.value)),
    vscode.debug.onDidTerminateDebugSession((ended) => ended.id === session.id && pick.hide()),
    pick.onDidHide(() => subscriptions.forEach((s) => s.dispose())),
  ];
  showHistory();
  pick.show();
  if (initial) {
    void evaluate(initial);
  }
}

async function toggle(session: vscode.DebugSession, node: ValueNode): Promise<void> {
  if (!node.children) {
    const { variables } = (await session.customRequest('variables', { variablesReference: node.reference })) as { variables: Variable[] };
    node.children = variables.slice(0, MAX_FIELDS).map((v) => ({ name: v.name, value: v.value, type: v.type, reference: v.variablesReference }));
    if (variables.length > MAX_FIELDS) {
      node.children.push({ value: t('… {0} more', variables.length - MAX_FIELDS), reference: 0 });
    }
  }
  node.open = !node.open;
}

function toItem(node: ValueNode, depth: number): Item {
  const chevron = node.reference ? (node.open ? '$(chevron-down) ' : '$(chevron-right) ') : '\u2003 ';
  const value = oneLine(node.value);
  return {
    label: `${'\u2003'.repeat(depth)}${chevron}${node.name === undefined ? value : `${node.name} = ${value}`}`,
    description: node.type,
    alwaysShow: true,
    buttons: [COPY],
    node,
  };
}
