[✎ Edit this guide](#do:edit)

# oMarker in 3 Minutes

Try as you read: the buttons at the end of each section do what they say. Close this whenever you like, and reopen it from "☰ → Help → Get Started".

## Writing and views

- Switch between four views at the bottom: **Live Preview** (formatted as you type; the line with the cursor shows its source), **Split** (source on the left, preview on the right, scrolled together), **Source** and **Preview**
- Type `/` on an empty line to insert a table, image, task list, math, diagram, date…
- Select text to get formatting buttons; bold <kbd>Ctrl</kbd>+<kbd>B</kbd>, italic <kbd>Ctrl</kbd>+<kbd>I</kbd>, link <kbd>Ctrl</kbd>+<kbd>K</kbd>
- Paste a screenshot and the image is saved to an `assets` folder next to the document

[▶ Switch to Split view](#do:view-split) [▶ Start a new document](#do:new)

## Find every feature

- **Command Palette** <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd>: find any feature by name, e.g. "export", "Git", "SSH"; the search box in the title bar works too
- Pin the commands you use most to the title bar (📌) for one-click access
- The "☰" menu at the top left has seven groups: Project, Git, Import & Export, Edit & Tools, AI & Terminal, Appearance, Help
- **Keyboard shortcuts** <kbd>F1</kbd>

[▶ Open the Command Palette](#do:palette) [▶ See keyboard shortcuts](#do:show-shortcuts)

<!-- if:desktop -->
## Projects and files

- After "Open Folder" a file tree appears on the left; every folder is a project that remembers its own tabs
- <kbd>Ctrl</kbd>+<kbd>P</kbd> opens a file quickly, <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> searches the whole folder
- Word, Excel, PowerPoint, PDF, Outlook messages and ZIP files open right in a tab
- You can also edit folders on a NAS (WebDAV) or a Linux host (SSH)

[▶ Open Folder…](#do:open-folder)

<!-- end -->
## Saving and exporting

- Saved files save automatically, and every save is kept in the history so you can compare and restore
- When the folder is a Git repository, <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>G</kbd> commits and syncs
- Export to PDF, Word (.docx) or HTML, saved next to the original by default; or play it as a presentation

[▶ Export PDF…](#do:export-pdf)

<!-- if:desktop -->
## Everyday tools

- <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>D</kbd> opens today's note: made from a template, with your assigned work items as tasks
- Focus mode keeps only the paragraph you're writing
- Check regional terms, typos and punctuation, and convert Simplified to Traditional Chinese in one go
- Save formats you write often as templates and apply them to new documents

[▶ Open today's note](#do:daily-note)

<!-- end -->
<!-- if:ado -->
## Teamwork (Azure DevOps)

- See **work items** from the bar on the left: descriptions and discussions are written in Markdown, `@` mentions a colleague, `#` links another work item
- 🔔 New assignments and updates are notified (also as Windows notifications); "Notify in Teams" reminds a colleague
- Edit the **Wiki** directly, compare versions, and keep a copy for offline reading

[▶ Open work items assigned to me](#do:workitems) [▶ Open the Wiki](#do:wiki)

<!-- end -->
<!-- if:no-ado -->
## Teamwork (Azure DevOps)

Connect to your company's Azure DevOps to read and edit work items and the Wiki in oMarker, without switching to a browser. [▶ Connect to Azure DevOps…](#do:ado)

<!-- end -->
<!-- if:desktop -->
## AI

- **AI collaboration**: use Claude Code or Codex in the terminal below; when AI changes a document, each change is marked and you decide whether to apply it
- **Assistant** <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd>: a chat on the right to ask questions, summarize, rewrite and translate
- On a work computer, check your company's policy before turning it on

[▶ AI Collaboration Settings…](#do:ai-settings)

<!-- end -->
<details>
<summary>Supported syntax (click to expand)</summary>

- [x] Tables, strikethrough (~~like this~~), autolinks: https://example.com
- [x] Task lists, footnotes, `[[Other document]]` links, `#tags`
- [x] Math: $E = mc^2$
- [x] Diagrams (Mermaid)

| Feature | Windows / Linux | macOS |
| --- | --- | --- |
| Command Palette | `Ctrl+Shift+P` | `⌘⇧P` |
| Quick Open | `Ctrl+P` | `⌘P` |
| Save | `Ctrl+S` | `⌘S` |
| Find and Replace | `Ctrl+F` | `⌘F` |

> [!TIP]
> Bold text right next to CJK characters is recognized correctly, no extra spaces needed.

```mermaid
graph LR
  Write --> Preview --> Export
```

</details>
