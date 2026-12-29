/**
 * Builds VS Code color theme JSON from an Islands palette. Pure: no `vscode` import.
 */
import symbolColors from '../../icons/symbol-colors.json';
import type { ThemePalette } from './palettes';

const TRANSPARENT = '#00000000';

export interface TokenColorRule {
  name: string;
  scope: string[];
  settings: { foreground?: string; fontStyle?: string };
}

export interface ColorThemeJson {
  $schema: string;
  name: string;
  type: 'dark' | 'light';
  semanticHighlighting: true;
  colors: Record<string, string>;
  tokenColors: TokenColorRule[];
  semanticTokenColors: Record<string, string | { foreground?: string; fontStyle?: string; italic?: boolean; strikethrough?: boolean }>;
}

/**
 * `color` as the most transparent color that looks exactly like it on `background`. VS Code draws word
 * and search highlights over the selection: opaque, they would hide it (a selected word looked like its
 * highlighted occurrences); translucent, the editor shows IntelliJ's color and a selection stays visible.
 */
export function overlayOn(color: string, background: string): string {
  const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const c = rgb(color);
  const b = rgb(background);
  // Smallest alpha for which every channel stays within 0..255.
  const needed = Math.max(...c.map((v, i) => (v < b[i] ? (b[i] - v) / b[i] : v > b[i] ? (v - b[i]) / (255 - b[i]) : 0)));
  if (needed === 0) {
    return TRANSPARENT;
  }
  const alpha = Math.ceil(needed * 255);
  const a = alpha / 255;
  const channel = (v: number, i: number) => Math.min(255, Math.max(0, Math.round((v - b[i] * (1 - a)) / a)));
  return `#${[...c.map(channel), alpha].map((v) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

export function buildWorkbenchColors(p: ThemePalette): Record<string, string> {
  const { ui, editor: e, vcs, terminal: t } = p;
  return {
    // Base
    foreground: ui.foreground,
    descriptionForeground: ui.secondaryForeground,
    disabledForeground: ui.disabledForeground,
    errorForeground: ui.error,
    focusBorder: ui.accent,
    contrastBorder: TRANSPARENT,
    'icon.foreground': ui.iconForeground,
    'widget.border': ui.popupBorder,
    'widget.shadow': p.type === 'dark' ? '#00000066' : '#0000001F',
    'selection.background': e.selection,
    'sash.hoverBorder': ui.accent,
    'textLink.foreground': ui.link,
    'textLink.activeForeground': ui.link,
    'progressBar.background': ui.accent,
    'toolbar.hoverBackground': ui.hover,
    'scrollbar.shadow': TRANSPARENT,
    'scrollbarSlider.background': ui.scrollbar,
    'scrollbarSlider.hoverBackground': ui.scrollbarHover,
    'scrollbarSlider.activeBackground': ui.scrollbarActive,

    // Frame: title bar, tool window stripes (activity bar), status bar
    'titleBar.activeBackground': ui.frame,
    'titleBar.inactiveBackground': ui.frame,
    'titleBar.activeForeground': ui.foreground,
    'titleBar.inactiveForeground': ui.secondaryForeground,
    'titleBar.border': ui.frame,
    'commandCenter.background': ui.frame,
    'commandCenter.activeBackground': ui.hover,
    'commandCenter.foreground': ui.foreground,
    'commandCenter.activeForeground': ui.foreground,
    'commandCenter.border': ui.border,
    'commandCenter.activeBorder': ui.popupBorder,
    'activityBar.background': ui.frame,
    'activityBar.foreground': ui.stripeSelectedForeground,
    'activityBar.inactiveForeground': ui.iconForeground,
    'activityBar.activeBackground': ui.stripeSelected,
    'activityBar.activeBorder': TRANSPARENT,
    'activityBar.activeFocusBorder': TRANSPARENT,
    'activityBar.border': ui.frame,
    'activityBarBadge.background': ui.accent,
    'activityBarBadge.foreground': ui.accentForeground,
    'statusBar.background': ui.frame,
    'statusBar.foreground': ui.secondaryForeground,
    'statusBar.border': ui.frame,
    'statusBar.focusBorder': ui.accent,
    'statusBar.noFolderBackground': ui.frame,
    'statusBar.noFolderForeground': ui.secondaryForeground,
    'statusBar.debuggingBackground': ui.frame,
    'statusBar.debuggingForeground': ui.secondaryForeground,
    'statusBar.debuggingBorder': ui.frame,
    'statusBarItem.hoverBackground': ui.inactiveSelection,
    'statusBarItem.hoverForeground': ui.foreground,
    'statusBarItem.activeBackground': ui.selection,
    'statusBarItem.remoteBackground': ui.frame,
    'statusBarItem.remoteForeground': ui.foreground,
    'statusBarItem.prominentBackground': ui.inactiveSelection,
    'statusBarItem.errorBackground': ui.frame,
    'statusBarItem.errorForeground': ui.error,
    'statusBarItem.warningBackground': ui.frame,
    'statusBarItem.warningForeground': ui.warning,

    // Islands: side bar (Project, Commit…), panel (Terminal, Problems…), editor
    'sideBar.background': ui.island,
    'sideBar.foreground': ui.foreground,
    'sideBar.border': ui.frame,
    'sideBarTitle.foreground': ui.foreground,
    'sideBarSectionHeader.background': ui.island,
    'sideBarSectionHeader.foreground': ui.foreground,
    'sideBarSectionHeader.border': TRANSPARENT,
    'panel.background': ui.island,
    'panel.border': ui.frame,
    'panelTitle.activeForeground': ui.foreground,
    'panelTitle.inactiveForeground': ui.secondaryForeground,
    'panelTitle.activeBorder': ui.accent,
    'panelSection.border': ui.border,
    'panelSectionHeader.background': ui.island,
    'editorGroup.border': ui.frame,
    'editorGroup.emptyBackground': ui.island,
    'editorGroupHeader.tabsBackground': ui.island,
    'editorGroupHeader.tabsBorder': ui.border,
    'editorGroupHeader.noTabsBackground': ui.island,
    'editorGroupHeader.border': TRANSPARENT,
    'tab.activeBackground': ui.tabSelected,
    'tab.unfocusedActiveBackground': ui.tabInactiveSelected,
    'tab.inactiveBackground': ui.island,
    'tab.activeForeground': ui.foreground,
    'tab.unfocusedActiveForeground': ui.foreground,
    'tab.inactiveForeground': ui.secondaryForeground,
    'tab.unfocusedInactiveForeground': ui.secondaryForeground,
    'tab.activeBorder': TRANSPARENT,
    'tab.unfocusedActiveBorder': TRANSPARENT,
    'tab.activeBorderTop': TRANSPARENT,
    'tab.unfocusedActiveBorderTop': TRANSPARENT,
    'tab.border': TRANSPARENT,
    'tab.hoverBackground': ui.hover,
    // VS Code's Modern UI: the selected tab under the mouse, where it is right after a click.
    'modernEditorTab.activeHoverBackground': ui.tabSelected,
    'tab.unfocusedHoverBackground': ui.hover,
    'tab.lastPinnedBorder': ui.border,
    'breadcrumb.background': ui.island,
    'breadcrumb.foreground': ui.secondaryForeground,
    'breadcrumb.focusForeground': ui.foreground,
    'breadcrumb.activeSelectionForeground': ui.foreground,
    'breadcrumbPicker.background': ui.popup,

    // Lists and trees
    'list.activeSelectionBackground': ui.selection,
    'list.activeSelectionForeground': ui.foreground,
    'list.activeSelectionIconForeground': ui.iconForeground,
    'list.inactiveSelectionBackground': ui.inactiveSelection,
    'list.inactiveSelectionForeground': ui.foreground,
    'list.focusBackground': ui.selection,
    'list.focusOutline': TRANSPARENT,
    'list.inactiveFocusOutline': TRANSPARENT,
    'list.focusAndSelectionOutline': TRANSPARENT,
    'list.hoverBackground': ui.listHover,
    'list.highlightForeground': ui.matchHighlight,
    'list.focusHighlightForeground': ui.matchHighlight,
    'list.errorForeground': ui.error,
    'list.warningForeground': ui.warning,
    'list.dropBackground': ui.inactiveSelection,
    'tree.indentGuidesStroke': ui.border,
    'tree.inactiveIndentGuidesStroke': ui.border,

    // Inputs and buttons
    'input.background': ui.island,
    'input.foreground': ui.foreground,
    'input.border': ui.inputBorder,
    'input.placeholderForeground': ui.disabledForeground,
    'inputOption.activeBackground': ui.selection,
    'inputOption.activeBorder': ui.accent,
    'inputOption.activeForeground': ui.foreground,
    'inputValidation.errorBackground': ui.popup,
    'inputValidation.errorBorder': ui.error,
    'inputValidation.warningBackground': ui.popup,
    'inputValidation.warningBorder': ui.warning,
    'inputValidation.infoBackground': ui.popup,
    'inputValidation.infoBorder': ui.info,
    'dropdown.background': ui.popup,
    'dropdown.listBackground': ui.popup,
    'dropdown.border': ui.inputBorder,
    'dropdown.foreground': ui.foreground,
    'checkbox.background': ui.island,
    'checkbox.border': ui.inputBorder,
    'checkbox.foreground': ui.foreground,
    'button.background': ui.accent,
    'button.foreground': ui.accentForeground,
    'button.hoverBackground': ui.accentHover,
    'button.border': TRANSPARENT,
    'button.separator': `${ui.accentForeground}66`,
    'button.secondaryBackground': ui.island,
    'button.secondaryForeground': ui.foreground,
    'button.secondaryHoverBackground': ui.hover,
    'badge.background': ui.inactiveSelection,
    'badge.foreground': ui.foreground,
    'keybindingLabel.background': ui.inactiveSelection,
    'keybindingLabel.foreground': ui.foreground,
    'keybindingLabel.border': TRANSPARENT,
    'keybindingLabel.bottomBorder': TRANSPARENT,

    // Popups: quick input (Search Everywhere), menus, widgets, notifications
    'quickInput.background': ui.popup,
    'quickInput.foreground': ui.foreground,
    'quickInputTitle.background': ui.popup,
    'quickInputList.focusBackground': ui.selection,
    'quickInputList.focusForeground': ui.foreground,
    'quickInputList.focusIconForeground': ui.iconForeground,
    'pickerGroup.foreground': ui.secondaryForeground,
    'pickerGroup.border': ui.border,
    'menu.background': ui.popup,
    'menu.foreground': ui.foreground,
    'menu.border': ui.popupBorder,
    'menu.selectionBackground': ui.selection,
    'menu.selectionForeground': ui.foreground,
    'menu.separatorBackground': ui.border,
    'menubar.selectionBackground': ui.hover,
    'editorWidget.background': ui.popup,
    'editorWidget.foreground': ui.foreground,
    'editorWidget.border': ui.popupBorder,
    'editorWidget.resizeBorder': ui.accent,
    'editorSuggestWidget.background': ui.popup,
    'editorSuggestWidget.border': ui.popupBorder,
    'editorSuggestWidget.foreground': ui.foreground,
    'editorSuggestWidget.selectedBackground': ui.selection,
    'editorSuggestWidget.selectedForeground': ui.foreground,
    'editorSuggestWidget.highlightForeground': ui.matchHighlight,
    'editorSuggestWidget.focusHighlightForeground': ui.matchHighlight,
    'editorSuggestWidgetStatus.foreground': ui.secondaryForeground,
    'editorHoverWidget.background': ui.popup,
    'editorHoverWidget.border': ui.popupBorder,
    'editorHoverWidget.statusBarBackground': ui.popup,
    'debugToolBar.background': ui.popup,
    'debugToolBar.border': ui.popupBorder,
    'notifications.background': ui.popup,
    'notifications.foreground': ui.foreground,
    'notifications.border': ui.popupBorder,
    'notificationToast.border': ui.popupBorder,
    'notificationCenter.border': ui.popupBorder,
    'notificationCenterHeader.background': ui.popup,
    'notificationsErrorIcon.foreground': ui.error,
    'notificationsWarningIcon.foreground': ui.warning,
    'notificationsInfoIcon.foreground': ui.info,
    'peekView.border': ui.accent,
    'peekViewTitle.background': ui.popup,
    'peekViewTitleLabel.foreground': ui.foreground,
    'peekViewTitleDescription.foreground': ui.secondaryForeground,
    'peekViewResult.background': ui.popup,
    'peekViewResult.selectionBackground': ui.selection,
    'peekViewResult.matchHighlightBackground': e.searchResultHighlight,
    'peekViewEditor.background': e.background,
    'peekViewEditor.matchHighlightBackground': e.searchResultHighlight,
    'peekViewEditorGutter.background': e.background,

    // Editor
    'editor.background': e.background,
    'editor.foreground': e.foreground,
    'editorCursor.foreground': e.caret,
    'editor.lineHighlightBackground': e.caretRow,
    'editor.lineHighlightBorder': TRANSPARENT,
    'editor.selectionBackground': e.selection,
    'editor.inactiveSelectionBackground': e.inactiveSelection,
    'editor.selectionHighlightBackground': overlayOn(e.identifierUnderCaret, e.background),
    'editor.wordHighlightBackground': overlayOn(e.identifierUnderCaret, e.background),
    'editor.wordHighlightStrongBackground': overlayOn(e.identifierUnderCaretWrite, e.background),
    'editor.wordHighlightTextBackground': overlayOn(e.identifierUnderCaret, e.background),
    'editor.findMatchBackground': e.searchResult,
    'editor.findMatchHighlightBackground': e.searchResultHighlight,
    'editor.findRangeHighlightBackground': `${ui.selection}40`,
    'editor.rangeHighlightBackground': `${ui.selection}40`,
    'editor.hoverHighlightBackground': overlayOn(e.identifierUnderCaret, e.background),
    'editorLineNumber.foreground': e.lineNumber,
    'editorLineNumber.activeForeground': e.activeLineNumber,
    'editorIndentGuide.background1': e.indentGuide,
    'editorIndentGuide.activeBackground1': e.activeIndentGuide,
    'editorWhitespace.foreground': e.whitespace,
    'editorRuler.foreground': ui.border,
    'editorBracketMatch.background': e.bracketMatch,
    'editorBracketMatch.border': TRANSPARENT,
    // IntelliJ does not colorize bracket pairs.
    'editorBracketHighlight.foreground1': e.foreground,
    'editorBracketHighlight.foreground2': e.foreground,
    'editorBracketHighlight.foreground3': e.foreground,
    'editorBracketHighlight.foreground4': e.foreground,
    'editorBracketHighlight.foreground5': e.foreground,
    'editorBracketHighlight.foreground6': e.foreground,
    'editorBracketHighlight.unexpectedBracket.foreground': e.errorUnderline,
    'editorError.foreground': e.errorUnderline,
    'editorWarning.foreground': e.warningUnderline,
    'editorInfo.foreground': e.infoUnderline,
    'editorUnnecessaryCode.opacity': '#000000A0',
    'editorInlayHint.background': e.inlayBackground,
    'editorInlayHint.foreground': e.inlayForeground,
    'editorCodeLens.foreground': ui.secondaryForeground,
    'editorLink.activeForeground': ui.link,
    'editorGutter.background': e.background,
    'editorGutter.addedBackground': e.gutterAdded,
    'editorGutter.modifiedBackground': e.gutterModified,
    'editorGutter.deletedBackground': e.gutterDeleted,
    // What is in the index (a resolved conflict, `git add` in a terminal) is a change like any other: VS Code fades it.
    'editorGutter.addedSecondaryBackground': e.gutterAdded,
    'editorGutter.modifiedSecondaryBackground': e.gutterModified,
    'editorGutter.deletedSecondaryBackground': e.gutterDeleted,
    'editorGutter.foldingControlForeground': ui.secondaryForeground,
    'editorOverviewRuler.border': TRANSPARENT,
    'editorOverviewRuler.errorForeground': e.errorUnderline,
    'editorOverviewRuler.warningForeground': e.warningUnderline,
    'editorOverviewRuler.infoForeground': e.infoUnderline,
    'editorOverviewRuler.addedForeground': e.gutterAdded,
    'editorOverviewRuler.modifiedForeground': e.gutterModified,
    'editorOverviewRuler.deletedForeground': e.gutterDeleted,
    'editorOverviewRuler.findMatchForeground': e.searchResult,
    'editorStickyScroll.background': e.background,
    'editorStickyScroll.shadow': p.type === 'dark' ? '#00000066' : '#0000001F',
    'editorStickyScrollHover.background': e.caretRow,
    'minimap.background': e.background,
    'editor.stackFrameHighlightBackground': `${ui.accent}30`,
    'editor.focusedStackFrameHighlightBackground': `${ui.accent}50`,

    // Diff and merge
    'diffEditor.insertedLineBackground': e.diffInsertedLine,
    'diffEditor.insertedTextBackground': e.diffInsertedText,
    'diffEditor.removedLineBackground': e.diffRemovedLine,
    'diffEditor.removedTextBackground': e.diffRemovedText,
    'diffEditor.border': ui.border,
    'diffEditor.diagonalFill': ui.border,
    'diffEditorGutter.insertedLineBackground': e.diffInsertedLine,
    'diffEditorGutter.removedLineBackground': e.diffRemovedLine,
    'merge.currentHeaderBackground': `${vcs.added}66`,
    'merge.currentContentBackground': `${vcs.added}26`,
    'merge.incomingHeaderBackground': `${vcs.modified}66`,
    'merge.incomingContentBackground': `${vcs.modified}26`,
    'mergeEditor.change.background': e.diffInsertedText,
    'mergeEditor.conflict.unhandledUnfocused.border': vcs.conflict,
    'mergeEditor.conflict.unhandledFocused.border': vcs.conflict,

    // VCS file status colors
    'gitDecoration.addedResourceForeground': vcs.added,
    'gitDecoration.modifiedResourceForeground': vcs.modified,
    'gitDecoration.deletedResourceForeground': vcs.deleted,
    'gitDecoration.renamedResourceForeground': vcs.renamed,
    'gitDecoration.untrackedResourceForeground': vcs.untracked,
    'gitDecoration.ignoredResourceForeground': vcs.ignored,
    'gitDecoration.conflictingResourceForeground': vcs.conflict,
    'gitDecoration.stageModifiedResourceForeground': vcs.modified,
    'gitDecoration.stageDeletedResourceForeground': vcs.deleted,
    'gitDecoration.submoduleResourceForeground': ui.secondaryForeground,

    // Terminal
    'terminal.background': ui.island,
    'terminal.foreground': e.foreground,
    'terminal.border': ui.border,
    'terminalCursor.foreground': e.caret,
    'terminal.selectionBackground': e.selection,
    'terminal.ansiBlack': t.black,
    'terminal.ansiRed': t.red,
    'terminal.ansiGreen': t.green,
    'terminal.ansiYellow': t.yellow,
    'terminal.ansiBlue': t.blue,
    'terminal.ansiMagenta': t.magenta,
    'terminal.ansiCyan': t.cyan,
    'terminal.ansiWhite': t.white,
    'terminal.ansiBrightBlack': t.brightBlack,
    'terminal.ansiBrightRed': t.brightRed,
    'terminal.ansiBrightGreen': t.brightGreen,
    'terminal.ansiBrightYellow': t.brightYellow,
    'terminal.ansiBrightBlue': t.brightBlue,
    'terminal.ansiBrightMagenta': t.brightMagenta,
    'terminal.ansiBrightCyan': t.brightCyan,
    'terminal.ansiBrightWhite': t.brightWhite,

    // Problems / debug / testing icons
    'problemsErrorIcon.foreground': ui.error,
    'problemsWarningIcon.foreground': ui.warning,
    'problemsInfoIcon.foreground': ui.info,
    'debugIcon.breakpointForeground': ui.error,
    'debugIcon.startForeground': ui.success,
    'testing.iconPassed': ui.success,
    'testing.iconFailed': ui.error,
    // Symbol icon colors (Outline, completion, breadcrumbs), extracted from IntelliJ's node icons.
    ...symbolColors[p.type],

    'welcomePage.tileBackground': ui.popup,
    'welcomePage.tileHoverBackground': ui.hover,
    'settings.headerForeground': ui.foreground,
    'settings.modifiedItemIndicator': ui.accent,
  };
}

function rule(name: string, scope: string[], foreground?: string, fontStyle?: string): TokenColorRule {
  return { name, scope, settings: { ...(foreground && { foreground }), ...(fontStyle !== undefined && { fontStyle }) } };
}

export function buildTokenColors(p: ThemePalette): TokenColorRule[] {
  const s = p.syntax;
  return [
    rule('Default text', ['source', 'text', 'variable', 'meta.definition.variable', 'variable.parameter', 'entity.name.type', 'support.type', 'support.class', 'entity.name.class', 'entity.other.inherited-class', 'punctuation', 'meta.brace', 'keyword.operator', 'storage.type.function.arrow'], s.text, ''),
    rule('Keywords', ['keyword', 'storage.type', 'storage.modifier', 'keyword.operator.new', 'keyword.operator.expression', 'keyword.operator.logical.python', 'keyword.control', 'variable.language', 'constant.language', 'support.type.primitive', 'support.type.builtin', 'entity.name.type.primitive', 'storage.type.primitive'], s.keyword),
    rule('Strings', ['string', 'string.quoted', 'string.template', 'punctuation.definition.string'], s.string),
    rule('Template expressions', ['meta.template.expression', 'punctuation.definition.template-expression'], s.keyword),
    rule('Numbers', ['constant.numeric', 'keyword.other.unit'], s.number),
    rule('Escapes', ['constant.character.escape', 'constant.character.format'], s.escape),
    rule('Regular expressions', ['string.regexp'], s.regexp),
    rule('Comments', ['comment', 'punctuation.definition.comment'], s.comment, ''),
    rule('Doc comments', ['comment.block.documentation', 'comment.block.javadoc', 'comment.block.documentation punctuation.definition.comment'], s.docComment, 'italic'),
    rule('Doc tags', ['storage.type.class.jsdoc', 'storage.type.class.javadoc', 'keyword.other.documentation', 'comment.block.documentation entity.name.type', 'comment.block.documentation variable'], s.docTag, 'italic'),
    rule('Function declarations', ['entity.name.function', 'meta.definition.method entity.name.function', 'meta.function entity.name.function'], s.functionDeclaration),
    rule('Function calls (JS/TS)', ['meta.function-call.ts entity.name.function', 'meta.function-call.tsx entity.name.function', 'meta.function-call.js entity.name.function', 'support.function'], s.functionCall),
    rule('Method calls (Java)', ['meta.method-call.java entity.name.function', 'meta.function-call.java entity.name.function'], s.text),
    rule('Fields and properties', ['variable.other.property', 'variable.other.object.property', 'meta.definition.property variable', 'variable.other.member', 'variable.other.definition.java', 'support.variable.property', 'entity.name.variable.field'], s.field),
    rule('Constants and enum members', ['variable.other.constant.property', 'variable.other.enummember', 'constant.other.enum', 'variable.other.constant.java'], s.field, 'italic'),
    rule('Annotations and decorators', ['storage.type.annotation', 'punctuation.definition.annotation', 'meta.declaration.annotation', 'meta.decorator', 'punctuation.decorator', 'meta.decorator entity.name.function', 'meta.decorator variable.other.readwrite'], s.annotation),
    // Java grammar: class types are `storage.type.java`, package / import names `storage.modifier.*`.
    // IntelliJ keeps both plain text; only primitives (int, void…) are keywords.
    rule('Java class types and package names', ['storage.type.java', 'storage.type.object.array.java', 'storage.modifier.package.java', 'storage.modifier.import.java'], s.text),
    rule('Java primitives', ['storage.type.primitive.java', 'storage.type.primitive.array.java'], s.keyword),
    rule('Type parameters', ['entity.name.type.type-parameter', 'storage.type.generic.java', 'meta.type.parameters entity.name.type'], s.typeParameter),
    rule('Labels', ['entity.name.label'], s.label),
    rule('Markup tags', ['entity.name.tag', 'punctuation.definition.tag', 'meta.tag.sgml', 'entity.name.tag.html', 'entity.name.tag.xml'], s.markupTag),
    rule('Markup attributes', ['entity.other.attribute-name', 'entity.other.attribute-name.html'], s.markupAttribute),
    rule('Markup attribute values', ['meta.attribute string', 'string.quoted.double.html', 'string.quoted.single.html', 'string.quoted.double.xml'], s.markupAttributeValue),
    rule('Markup entities', ['constant.character.entity', 'punctuation.definition.entity'], s.markupEntity),
    rule('Angular template bindings', ['entity.other.attribute-name.ng', 'entity.other.ng-binding-name', 'support.type.ng-binding-name', 'meta.ng-binding'], s.markupAttribute),
    rule('CSS properties', ['support.type.property-name.css', 'support.type.property-name.scss', 'support.type.property-name.less', 'meta.property-name.scss'], s.cssProperty),
    rule('CSS selectors', ['entity.other.attribute-name.class.css', 'entity.other.attribute-name.id.css', 'entity.other.attribute-name.class.scss', 'entity.other.attribute-name.id.scss', 'entity.name.tag.css', 'entity.name.tag.scss', 'entity.other.attribute-name.pseudo-class.css', 'entity.other.attribute-name.pseudo-element.css'], s.cssSelector),
    rule('CSS values', ['support.constant.property-value.css', 'support.constant.property-value.scss', 'support.constant.color', 'constant.other.color.rgb-value'], s.string),
    rule('SCSS variables', ['variable.scss', 'variable.other.sass', 'variable.css'], s.field),
    rule('CSS at-rules', ['keyword.control.at-rule', 'punctuation.definition.keyword.css', 'keyword.control.at-rule.scss'], s.keyword),
    rule('JSON keys', ['support.type.property-name.json', 'support.type.property-name.jsonc', 'support.type.property-name.json punctuation.support.type.property-name'], s.jsonKey),
    rule('YAML keys', ['entity.name.tag.yaml'], s.yamlKey),
    rule('YAML anchors', ['entity.name.type.anchor.yaml', 'variable.other.alias.yaml'], s.annotation),
    rule('Markdown headings', ['markup.heading', 'entity.name.section.markdown', 'punctuation.definition.heading.markdown'], s.mdHeading, 'bold'),
    rule('Markdown links', ['markup.underline.link', 'string.other.link', 'meta.link'], s.mdLink),
    rule('Markdown code', ['markup.inline.raw', 'markup.fenced_code.block', 'markup.raw'], s.mdCode),
    rule('Markdown emphasis', ['markup.italic'], undefined, 'italic'),
    rule('Markdown strong', ['markup.bold'], undefined, 'bold'),
    rule('Markdown strike', ['markup.strikethrough'], undefined, 'strikethrough'),
    rule('Markdown lists and quotes', ['punctuation.definition.list.begin.markdown', 'markup.quote', 'punctuation.definition.quote.begin.markdown'], s.keyword),
    rule('Diff inserted', ['markup.inserted'], p.vcs.added),
    rule('Diff deleted', ['markup.deleted'], p.vcs.deleted),
    rule('Diff changed', ['markup.changed'], p.vcs.modified),
    rule('Invalid', ['invalid', 'invalid.illegal'], s.invalid),
    rule('Deprecated', ['invalid.deprecated'], undefined, 'strikethrough'),
  ];
}

export function buildSemanticTokenColors(p: ThemePalette): ColorThemeJson['semanticTokenColors'] {
  const s = p.syntax;
  return {
    // Fields and properties (IntelliJ "Instance field"), italic when static.
    property: s.field,
    'property.static': { foreground: s.field, italic: true },
    'property.readonly.static': { foreground: s.field, italic: true },
    enumMember: { foreground: s.field, italic: true },
    // Functions: declarations are colored; Java calls stay plain text, JS/TS calls are colored.
    'function.declaration': s.functionDeclaration,
    'method.declaration': s.functionDeclaration,
    function: s.functionCall,
    method: s.functionCall,
    'method:java': s.text,
    'method.declaration:java': s.functionDeclaration,
    'method.static': { italic: true },
    'function.defaultLibrary': s.functionCall,
    // Types stay plain text, as in IntelliJ's default schemes.
    class: s.text,
    interface: s.text,
    enum: s.text,
    struct: s.text,
    type: s.text,
    namespace: s.text,
    typeParameter: s.typeParameter,
    parameter: s.text,
    variable: s.text,
    'variable.readonly.static': { foreground: s.field, italic: true },
    annotation: s.annotation,
    annotationMember: s.text,
    decorator: s.annotation,
    keyword: s.keyword,
    modifier: s.keyword,
    '*.deprecated': { strikethrough: true },
  };
}

/** Colors contributed by UnIntelliJ (`contributes.colors`), used by its widgets and Islands+. */
export const EXTENSION_COLORS: { id: string; description: string; value: (p: ThemePalette) => string }[] = [
  { id: 'unintellij.testFileBackground', description: 'Background of test files in Project, Commit and Search Everywhere.', value: (p) => p.ui.testFileBackground },
  { id: 'unintellij.searchMatchBackground', description: 'Background of the letters found, in Search Everywhere.', value: (p) => p.ui.searchMatchBackground },
  { id: 'unintellij.searchMatchForeground', description: 'Letters found, in Search Everywhere.', value: (p) => p.ui.searchMatchForeground },
  { id: 'unintellij.tabSelectedBorder', description: 'Frame of the selected editor tab (Islands+).', value: (p) => p.ui.tabSelectedBorder },
  { id: 'unintellij.tabInactiveSelectedBorder', description: 'Frame of the selected editor tab in an unfocused group (Islands+).', value: (p) => p.ui.tabInactiveSelectedBorder },
  { id: 'unintellij.incomingCommits', description: 'Incoming commits count of the branch widget.', value: (p) => p.ui.accent },
  { id: 'unintellij.todoForeground', description: 'TODO and FIXME comments, like IntelliJ.', value: (p) => p.editor.todo },
  { id: 'unintellij.todoStripe', description: 'Scrollbar mark of TODO and FIXME comments.', value: (p) => p.editor.todoStripe },
  { id: 'unintellij.outgoingCommits', description: 'Outgoing commits count of the branch widget.', value: (p) => p.ui.success },
  { id: 'unintellij.operationContinue', description: 'Continue button of the branch widget (merge, rebase, cherry-pick or revert under way).', value: (p) => p.ui.success },
  { id: 'unintellij.operationAbort', description: 'Abort button of the branch widget (merge, rebase, cherry-pick or revert under way).', value: (p) => p.ui.error },
];

export function buildExtensionColors(p: ThemePalette): Record<string, string> {
  return Object.fromEntries(EXTENSION_COLORS.map((c) => [c.id, c.value(p)]));
}

/** `contributes.colors`: defaults for other themes come from the Islands palette of the same kind. */
export function buildColorContribution(dark: ThemePalette, light: ThemePalette): { id: string; description: string; defaults: Record<string, string> }[] {
  return EXTENSION_COLORS.map((c) => ({
    id: c.id,
    description: c.description,
    defaults: { dark: c.value(dark), light: c.value(light), highContrast: c.value(dark), highContrastLight: c.value(light) },
  }));
}

export function buildColorTheme(p: ThemePalette): ColorThemeJson {
  return {
    $schema: 'vscode://schemas/color-theme',
    name: p.label,
    type: p.type,
    semanticHighlighting: true,
    colors: { ...buildWorkbenchColors(p), ...buildExtensionColors(p) },
    tokenColors: buildTokenColors(p),
    semanticTokenColors: buildSemanticTokenColors(p),
  };
}

/** File name of the generated theme, relative to the `themes/` folder. */
export function themeFileName(p: ThemePalette): string {
  return `${p.label.toLowerCase().replace(/\s+/g, '-')}-color-theme.json`;
}
