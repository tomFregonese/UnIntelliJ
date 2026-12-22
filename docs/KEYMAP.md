# Keymap

<!-- Generated from src/keymap/keymap.ts by `npm run gen` — do not edit. -->

UnIntelliJ reproduces IntelliJ's default **Windows** and **macOS** keymaps. The one used is chosen by
`unintellij.keymap.layout` (`auto` follows the OS). Any action can be disabled by adding its ID to
`unintellij.keymap.disabledActions`.

## Navigation

| Action | Windows | macOS | ID |
|---|---|---|---|
| Search Everywhere | `Double Shift` | `⇧⇧` | `SearchEverywhere` |
| Find Action | `Ctrl+Shift+A` | `⌘⇧A` | `GotoAction` |
| Go to Class | `Ctrl+N` | `⌘O` | `GotoClass` |
| Go to File | `Ctrl+Shift+N` | `⌘⇧O` | `GotoFile` |
| Go to Symbol | `Ctrl+Alt+Shift+N` | `⌘⌥O` | `GotoSymbol` |
| Text | `Ctrl+Alt+Shift+E` | `⌘⌥⇧E` | `TextSearchAction` |
| Recent Files | `Ctrl+E` | `⌘E` | `RecentFiles` |
| Recent Locations | `Ctrl+Shift+E` | `⌘⇧E` | `RecentLocations` |
| File Structure | `Ctrl+F12` | `⌘F12` | `FileStructurePopup` |
| Go to Line:Column | `Ctrl+G` | `⌘L` | `GotoLine` |
| Go to Declaration or Usages | `Ctrl+B` | `⌘B` | `GotoDeclaration` |
| Go to Implementation(s) | `Ctrl+Alt+B` | `⌘⌥B` | `GotoImplementation` |
| Go to Type Declaration | `Ctrl+Shift+B` | `⌘⇧B` | `GotoTypeDeclaration` |
| Toggle Bookmark | `F11` | `F3` | `ToggleBookmark` |
| Toggle Bookmark with Mnemonic… | `Ctrl+F11` | `⌥F3` | `ToggleBookmarkWithMnemonic` |
| Show Bookmarks | `Shift+F11` | `⌘F3` | `ShowBookmarks` |
| Go to Bookmark 1 | `Ctrl+1` | `⌃1` | `GotoBookmark1` |
| Toggle Bookmark 1 | `Ctrl+Shift+1` | `⌃⇧1` | `ToggleBookmark1` |
| Go to Bookmark 2 | `Ctrl+2` | `⌃2` | `GotoBookmark2` |
| Toggle Bookmark 2 | `Ctrl+Shift+2` | `⌃⇧2` | `ToggleBookmark2` |
| Go to Bookmark 3 | `Ctrl+3` | `⌃3` | `GotoBookmark3` |
| Toggle Bookmark 3 | `Ctrl+Shift+3` | `⌃⇧3` | `ToggleBookmark3` |
| Go to Bookmark 4 | `Ctrl+4` | `⌃4` | `GotoBookmark4` |
| Toggle Bookmark 4 | `Ctrl+Shift+4` | `⌃⇧4` | `ToggleBookmark4` |
| Go to Bookmark 5 | `Ctrl+5` | `⌃5` | `GotoBookmark5` |
| Toggle Bookmark 5 | `Ctrl+Shift+5` | `⌃⇧5` | `ToggleBookmark5` |
| Go to Bookmark 6 | `Ctrl+6` | `⌃6` | `GotoBookmark6` |
| Toggle Bookmark 6 | `Ctrl+Shift+6` | `⌃⇧6` | `ToggleBookmark6` |
| Go to Bookmark 7 | `Ctrl+7` | `⌃7` | `GotoBookmark7` |
| Toggle Bookmark 7 | `Ctrl+Shift+7` | `⌃⇧7` | `ToggleBookmark7` |
| Go to Bookmark 8 | `Ctrl+8` | `⌃8` | `GotoBookmark8` |
| Toggle Bookmark 8 | `Ctrl+Shift+8` | `⌃⇧8` | `ToggleBookmark8` |
| Go to Bookmark 9 | `Ctrl+9` | `⌃9` | `GotoBookmark9` |
| Toggle Bookmark 9 | `Ctrl+Shift+9` | `⌃⇧9` | `ToggleBookmark9` |
| Go to Bookmark 0 | `Ctrl+0` | `⌃0` | `GotoBookmark0` |
| Toggle Bookmark 0 | `Ctrl+Shift+0` | `⌃⇧0` | `ToggleBookmark0` |
| Go to Super Method | `Ctrl+U` | `⌘U` | `GotoSuperMethod` |
| Call Hierarchy | `Ctrl+Alt+H` | `⌃⌥H` | `CallHierarchy` |
| Type Hierarchy | `Ctrl+H` | `⌃H` | `TypeHierarchy` |
| Find Usages | `Alt+F7` | `⌥F7` | `FindUsages` |
| Show Usages | `Ctrl+Alt+F7` | `⌘⌥F7` | `ShowUsages` |
| Highlight Usages in File | `Ctrl+Shift+F7` | `⌘⇧F7` | `HighlightUsagesInFile` |
| Next Highlighted Usage |  | `⌃⌥↓` | `GotoNextElementUnderCaretUsage` |
| Previous Highlighted Usage |  | `⌃⌥↑` | `GotoPrevElementUnderCaretUsage` |
| Quick Definition | `Ctrl+Shift+I` | `⌥Space` | `QuickImplementations` |
| Quick Type Definition |  |  | `QuickTypeDefinition` |
| Quick Documentation | `Ctrl+Q` | `F1` | `QuickJavaDoc` |
| Error Description | `Ctrl+F1` | `⌘F1` | `ShowErrorDescription` |
| Parameter Info | `Ctrl+P` | `⌘P` | `ParameterInfo` |
| Back | `Alt+←` | `⌘[` | `Back` |
| Forward | `Alt+→` | `⌘]` | `Forward` |
| Last Edit Location | `Ctrl+Shift+Backspace` | `⌘⇧⌫` | `JumpToLastChange` |
| Next Edit Location |  |  | `JumpToNextChange` |
| Next Method | `Alt+↓` | `⌃⇧↓` | `MethodDown` |
| Previous Method | `Alt+↑` | `⌃⇧↑` | `MethodUp` |
| Move Caret to Matching Brace | `Ctrl+Shift+M` | `⌃M` | `EditorMatchBrace` |
| Next Highlighted Error | `F2` | `F2` | `GotoNextError` |
| Previous Highlighted Error | `Shift+F2` | `⇧F2` | `GotoPreviousError` |
| Select In… (Project View) | `Alt+F1` | `⌥F1` | `SelectIn` |
| Find | `Ctrl+F` | `⌘F` | `Find` |
| Replace | `Ctrl+R` | `⌘R` | `Replace` |
| Find in Files | `Ctrl+Shift+F` | `⌘⇧F` | `FindInPath` |
| Replace in Files | `Ctrl+Shift+R` | `⌘⇧R` | `ReplaceInPath` |
| Find Next Occurrence | `F3` | `⌘G` | `FindNext` |
| Find Previous Occurrence | `Shift+F3` | `⌘⇧G` | `FindPrevious` |
| Next Occurrence of the Word at Caret | `Ctrl+F3` |  | `FindWordAtCaret` |
| Previous Occurrence of the Word at Caret | `Ctrl+Shift+F3` |  | `FindPrevWordAtCaret` |
| Search in Selection Only | `Ctrl+Alt+E` | `⌃⌥E` | `ToggleFindInSelection` |
| Next Occurrence | `Ctrl+Alt+↓` | `⌘⌥↓` | `NextOccurence` |
| Previous Occurrence | `Ctrl+Alt+↑` | `⌘⌥↑` | `PreviousOccurence` |

## Editing

| Action | Windows | macOS | ID |
|---|---|---|---|
| Show Context Actions | `Alt+Enter` | `⌥↩` | `ShowIntentionActions` |
| Basic Completion | `Ctrl+Space` | `⌃Space` | `CodeCompletion` |
| Type-Matching Completion | `Ctrl+Shift+Space` | `⌃⇧Space` | `SmartTypeCompletion` |
| Generate… | `Alt+Insert` | `⌘N` | `Generate` |
| Override Methods… | `Ctrl+O` | `⌃O` | `OverrideMethods` |
| Implement Methods… | `Ctrl+I` | `⌃I` | `ImplementMethods` |
| New… (Project View) | `Alt+Insert` | `⌘N` | `NewElement` |
| Cut (Project View) | `Ctrl+X` | `⌘X` | `$Cut` |
| Copy (Project View) | `Ctrl+C` | `⌘C` | `$Copy` |
| Paste (Project View) | `Ctrl+V` | `⌘V` | `$Paste` |
| Delete (Project View) | `DELETE` | `⌘⌫` | `$Delete` |
| Surround With… | `Ctrl+Alt+T` | `⌘⌥T` | `SurroundWith` |
| Insert Live Template… | `Ctrl+J` | `⌘J` | `InsertLiveTemplate` |
| Surround with Live Template… | `Ctrl+Alt+J` | `⌘⌥J` | `SurroundWithLiveTemplate` |
| Reformat Code | `Ctrl+Alt+L` | `⌘⌥L` | `ReformatCode` |
| Reformat Code (Selection) | `Ctrl+Alt+L` | `⌘⌥L` | `ReformatCodeSelection` |
| Optimize Imports | `Ctrl+Alt+O` | `⌃⌥O` | `OptimizeImports` |
| Auto-Indent Lines | `Ctrl+Alt+I` | `⌃⌥I` | `AutoIndentLines` |
| Extend Selection | `Shift+Alt+→` | `⌥↑` | `EditorSelectWord` |
| Shrink Selection | `Shift+Alt+←` | `⌥↓` | `EditorUnSelectWord` |
| Duplicate Line or Selection | `Ctrl+D` | `⌘D` | `EditorDuplicate` |
| Delete Line | `Ctrl+Y` | `⌘⌫` | `EditorDeleteLine` |
| Move Line Up | `Alt+Shift+↑` | `⌥⇧↑` | `MoveLineUp` |
| Move Line Down | `Alt+Shift+↓` | `⌥⇧↓` | `MoveLineDown` |
| Move Statement Up | `Ctrl+Shift+↑` | `⌘⇧↑` | `MoveStatementUp` |
| Move Statement Down | `Ctrl+Shift+↓` | `⌘⇧↓` | `MoveStatementDown` |
| Comment with Line Comment | `Ctrl+/` | `⌘/` | `CommentByLineComment` |
| Comment with Block Comment | `Ctrl+Shift+/` | `⌘⌥/` | `CommentByBlockComment` |
| Start New Line | `Shift+Enter` | `⇧↩` | `EditorStartNewLine` |
| Start New Line Before Current | `Ctrl+Alt+Enter` | `⌘⌥↩` | `EditorStartNewLineBefore` |
| Join Lines | `Ctrl+Shift+J` | `⌃⇧J` | `EditorJoinLines` |
| Toggle Case | `Ctrl+Shift+U` | `⌘⇧U` | `EditorToggleCase` |
| Sort Lines |  |  | `EditorSortLines` |
| Transpose |  |  | `EditorTranspose` |
| Convert Indents to Spaces |  |  | `ConvertIndentsToSpaces` |
| Column Selection Mode | `Alt+Shift+Insert` | `⌘⇧8` | `EditorToggleColumnMode` |
| Add Carets to Ends of Selected Lines | `Alt+Shift+G` | `⌥⇧G` | `EditorAddCaretPerSelectedLine` |
| Add Selection for Next Occurrence | `Alt+J` | `⌃G` | `SelectNextOccurrence` |
| Unselect Occurrence | `Alt+Shift+J` | `⌃⇧G` | `UnselectPreviousOccurrence` |
| Select All Occurrences | `Ctrl+Alt+Shift+J` | `⌃⌘G` | `SelectAllOccurrences` |
| Collapse | `Ctrl+-` | `⌘-` | `CollapseRegion` |
| Expand | `Ctrl+=` | `⌘=` | `ExpandRegion` |
| Collapse All | `Ctrl+Shift+-` | `⌘⇧-` | `CollapseAllRegions` |
| Expand All | `Ctrl+Shift+=` | `⌘⇧=` | `ExpandAllRegions` |
| Collapse Recursively | `Ctrl+Alt+-` | `⌘⌥-` | `CollapseRegionRecursively` |
| Expand Recursively | `Ctrl+Alt+=` | `⌘⌥=` | `ExpandRegionRecursively` |
| Collapse Doc Comments |  |  | `CollapseDocComments` |
| Redo | `Ctrl+Shift+Z` | `⌘⇧Z` | `Redo` |
| Copy Absolute Path | `Ctrl+Shift+C` | `⌘⇧C` | `CopyPaths` |

## Refactoring

| Action | Windows | macOS | ID |
|---|---|---|---|
| Refactor This… | `Ctrl+Alt+Shift+T` | `⌃T` | `Refactorings.QuickListPopupAction` |
| Rename… | `Shift+F6` | `⇧F6` | `RenameElement` |
| Rename File… (Project View) | `Shift+F6` | `⇧F6` | `RenameFile` |
| Extract Method… | `Ctrl+Alt+M` | `⌘⌥M` | `ExtractMethod` |
| Introduce Variable… | `Ctrl+Alt+V` | `⌘⌥V` | `IntroduceVariable` |
| Introduce Constant… | `Ctrl+Alt+C` | `⌘⌥C` | `IntroduceConstant` |
| Introduce Field… | `Ctrl+Alt+F` | `⌘⌥F` | `IntroduceField` |
| Introduce Parameter… | `Ctrl+Alt+P` | `⌘⌥P` | `IntroduceParameter` |
| Inline… | `Ctrl+Alt+N` | `⌘⌥N` | `Inline` |
| Move… | `F6` | `F6` | `Move` |
| Change Signature… | `Ctrl+F6` | `⌘F6` | `ChangeSignature` |

## Tool Windows

| Action | Windows | macOS | ID |
|---|---|---|---|
| Project | `Alt+1` | `⌘1` | `ActivateProjectToolWindow` |
| Find | `Alt+3` | `⌘3` | `ActivateFindToolWindow` |
| Bookmarks | `Alt+2` | `⌘2` | `ActivateBookmarksToolWindow` |
| Run | `Alt+4` | `⌘4` | `ActivateRunToolWindow` |
| Debug | `Alt+5` | `⌘5` | `ActivateDebugToolWindow` |
| Problems | `Alt+6` | `⌘6` | `ActivateProblemsViewToolWindow` |
| Structure | `Alt+7` | `⌘7` | `ActivateStructureToolWindow` |
| Services | `Alt+8` | `⌘8` | `ActivateServicesToolWindow` |
| Git | `Alt+9` | `⌘9` | `ActivateVersionControlToolWindow` |
| Commit | `Alt+0` | `⌘0` | `ActivateCommitToolWindow` |
| Terminal | `Alt+F12` | `⌥F12` | `ActivateTerminalToolWindow` |
| Hide Active Tool Window | `Shift+Esc` | `⇧⎋` | `HideActiveWindow` |
| Focus Editor | `Esc` | `⎋` | `FocusEditor` |
| Hide All Tool Windows | `Ctrl+Shift+F12` | `⌘⇧F12` | `HideAllWindows` |
| Maximize Tool Window | `Ctrl+Shift+'` | `⌘⇧'` | `MaximizeToolWindow` |
| Stretch Tool Window to Left | `Ctrl+Alt+Shift+←` | `⌃⌥←` | `ResizeToolWindowLeft` |
| Stretch Tool Window to Right | `Ctrl+Alt+Shift+→` | `⌃⌥→` | `ResizeToolWindowRight` |
| Stretch Tool Window to Top | `Ctrl+Alt+Shift+↑` | `⌃⌥↑` | `ResizeToolWindowUp` |
| Stretch Tool Window to Bottom | `Ctrl+Alt+Shift+↓` | `⌃⌥↓` | `ResizeToolWindowDown` |
| Settings… | `Ctrl+Alt+S` | `⌘,` | `ShowSettings` |
| Quick Switch Scheme… | `Ctrl+`` | `⌃`` | `QuickChangeScheme` |
| Toggle Distraction Free Mode |  |  | `ToggleDistractionFreeMode` |
| Increase Font Size in All Editors | `Alt+Shift+.` | `⌃⇧.` | `EditorIncreaseFontSizeGlobal` |
| Decrease Font Size in All Editors | `Alt+Shift+,` | `⌃⇧,` | `EditorDecreaseFontSizeGlobal` |
| Zoom In IDE | `Alt+Shift+=` | `⌃⌥=` | `ZoomInIdeAction` |
| Zoom Out IDE | `Alt+Shift+-` | `⌃⌥-` | `ZoomOutIdeAction` |

## Version Control

| Action | Windows | macOS | ID |
|---|---|---|---|
| Commit… | `Ctrl+K` | `⌘K` | `CheckinProject` |
| Commit and Push… | `Ctrl+Alt+K` | `⌘⌥K` | `Git.Commit.And.Push.Executor` |
| Push… | `Ctrl+Shift+K` | `⌘⇧K` | `Vcs.Push` |
| Update Project… | `Ctrl+T` | `⌘T` | `Vcs.UpdateProject` |
| Rollback… | `Ctrl+Alt+Z` | `⌘⌥Z` | `ChangesView.Revert` |
| VCS Operations Popup… | `Alt+`` | `⌃V` | `Vcs.QuickListPopupAction` |
| Branches… | `Ctrl+Shift+`` | `⌘⇧`` | `Git.Branches` |
| Next Change | `Ctrl+Alt+Shift+↓` | `⌃⌥⇧↓` | `VcsShowNextChangeMarker` |
| Previous Change | `Ctrl+Alt+Shift+↑` | `⌃⌥⇧↑` | `VcsShowPrevChangeMarker` |
| Next Difference | `F7` | `F7` | `NextDiff` |
| Previous Difference | `Shift+F7` | `⇧F7` | `PreviousDiff` |
| Compare with Clipboard |  |  | `CompareClipboardWithSelection` |
| Local History: Show History… |  |  | `LocalHistory.ShowHistory` |

## Run and Debug

| Action | Windows | macOS | ID |
|---|---|---|---|
| Run | `Shift+F10` | `⌃R` | `Run` |
| Debug | `Shift+F9` | `⌃D` | `Debug` |
| Run Context Configuration | `Ctrl+Shift+F10` | `⌃⇧R` | `RunClass` |
| Debug Context Configuration | `Ctrl+Shift+F9` | `⌃⇧D` | `DebugClass` |
| Run… | `Alt+Shift+F10` | `⌃⌥R` | `ChooseRunConfiguration` |
| Debug… | `Alt+Shift+F9` | `⌃⌥D` | `ChooseDebugConfiguration` |
| Stop | `Ctrl+F2` | `⌘F2` | `Stop` |
| Rerun | `Ctrl+F5` | `⌘R` | `Rerun` |
| Toggle Line Breakpoint | `Ctrl+F8` | `⌘F8` | `ToggleLineBreakpoint` |
| View Breakpoints… | `Ctrl+Shift+F8` | `⌘⇧F8` | `ViewBreakpoints` |
| Edit Breakpoint | `Ctrl+Shift+F8` | `⌘⇧F8` | `EditBreakpoint` |
| Mute Breakpoints |  |  | `XDebugger.MuteBreakpoints` |
| Step Over | `F8` | `F8` | `StepOver` |
| Step Into | `F7` | `F7` | `StepInto` |
| Smart Step Into | `Shift+F7` | `⇧F7` | `SmartStepInto` |
| Step Out | `Shift+F8` | `⇧F8` | `StepOut` |
| Resume Program | `F9` | `⌘⌥R` | `Resume` |
| Evaluate Expression… | `Alt+F8` | `⌥F8` | `EvaluateExpression` |
| Quick Evaluate Expression | `Ctrl+Alt+F8` | `⌘⌥F8` | `QuickEvaluateExpression` |
| Add to Watches |  |  | `Debugger.AddToWatch` |
| Run to Cursor | `Alt+F9` | `⌥F9` | `RunToCursor` |
| Load Maven Changes | `Ctrl+Shift+O` |  | `Maven.Reimport` |

## Database

| Action | Windows | macOS | ID |
|---|---|---|---|
| Execute (SQL) | `Ctrl+Enter` | `⌘↩` | `Console.Jdbc.Execute` |

## Tabs and Windows

| Action | Windows | macOS | ID |
|---|---|---|---|
| Select Next Tab | `Ctrl+PAGEDOWN` | `⌘⇧]` | `NextTab` |
| Select Previous Tab | `Ctrl+PAGEUP` | `⌘⇧[` | `PreviousTab` |
| Close Tab | `Ctrl+F4` | `⌘W` | `CloseContent` |
| Reopen Closed Tab | `Ctrl+Shift+T` | `⌘⇧T` | `ReopenClosedTab` |
| Close All Tabs |  |  | `CloseAllEditors` |
| Close Other Tabs |  |  | `CloseAllEditorsButActive` |
| Close Tabs to the Right |  |  | `CloseAllToTheRight` |
| Close Unmodified Tabs |  |  | `CloseAllUnmodifiedEditors` |
| Pin Active Tab |  |  | `PinActiveEditorTab` |
| Split Right |  |  | `SplitVertically` |
| Split Down |  |  | `SplitHorizontally` |
| Split and Move Right |  |  | `MoveTabRight` |
| Unsplit |  |  | `Unsplit` |
| Go to Next Splitter |  | `⌥Tab` | `NextSplitter` |
| Open Tab in New Window | `Shift+F4` | `⇧F4` | `EditSourceInNewWindow` |
| Switcher | `Ctrl+Tab` | `⌃Tab` | `Switcher` |
| Save All | `Ctrl+S` | `⌘S` | `SaveAll` |
| New Scratch File… | `Ctrl+Alt+Shift+Insert` | `⌘⇧N` | `NewScratchFile` |
