# Chat Cleaner

**English** · [Español](README.es.md)

A browser extension for Chromium-based browsers (Chrome, Edge, Brave) that bulk-deletes conversations in **ChatGPT**, **Gemini** and **Claude** while keeping the ones you have pinned or starred.

It works by clicking through each service's own web interface, inside the open tab and with your normal session. It uses no servers and stores no data: it only requests the `activeTab` and `scripting` permissions, which take effect when you click the extension icon.

> ⚠️ Deleting a chat cannot be undone. Review the list before confirming.

> The extension's panel is in Spanish. Button names below are shown as they appear on screen, with their English meaning.

## Installation

1. Download this repository: **Code → Download ZIP** and unzip it, or clone it:
   ```
   git clone https://github.com/opcionmatematica-creator/chat-cleaner.git
   ```
2. Open your browser's extensions page:
   - Chrome: `chrome://extensions`
   - Edge: `edge://extensions`
   - Brave: `brave://extensions`
3. Turn on **Developer mode**.
4. Click **Load unpacked** and select the folder that contains `manifest.json`.

It works the same on Windows, macOS and Linux.

## Usage

1. Open ChatGPT, Gemini or Claude while signed in, and keep the chat history visible in the sidebar.
2. Click the **Limpiador de chats** icon in the extensions menu. A panel opens in the corner of the page.
3. Click **Revisar chats** (*review chats*). The panel opens each chat's menu and classifies it:
   - **protegido** (*protected*): pinned or starred. Never selected.
   - **no fijado** (*not pinned*): can be deleted.
   - **verifica si es favorito** (*check if starred*, Claude only): select it manually only if you recognize it.
4. Click **Seleccionar no fijados** (*select unpinned*) and untick any chats you want to keep.
5. Click **Borrar seleccionados** (*delete selected*), type `BORRAR` and click **Confirmar borrado** (*confirm deletion*).
6. Reload the page and click **Revisar chats** to check that nothing is left. The sidebar, especially in Gemini, does not always reflect what was really deleted.

If the panel does not recognize the history, click **Calibrar menú** (*calibrate menu*) and then the **⋯** button of any chat.

Click **Cancelar** (*cancel*) or press **Esc** to stop any operation.

> **Keep the tab visible until it finishes.** Deleting many chats takes several minutes. If you switch tabs, minimize the window or cover it with another one, the batch pauses and resumes by itself when you come back.

### What gets reviewed in each service

- The panel scrolls through the whole sidebar history and loads older chats automatically.
- **Claude**: the sidebar only lists recent chats. For older ones, open **Chats** (`claude.ai/recents`) and repeat the process there.
- Chats inside **projects** and **archived** chats are left out.

## Safety

Before deleting each chat, the extension reopens its menu and checks that it is still not pinned. If the row changed, disappeared, or an unexpected window shows up, it skips that chat and moves on. After three failures in a row it stops the batch.

## Limitations

The extension recognizes menus by their Spanish and English labels. If a service changes its interface, the extension may stop recognizing the buttons; in that case the panel skips chats instead of deleting them.

To apply an update: download the new version, click **Update** on the extensions page and reload the service's tab.

## Help pages

- [ChatGPT: pinned chats](https://help.openai.com/en/articles/6825453-how-do-i-use-chatgpt-with-browsing)
- [Gemini: manage recent and pinned chats](https://support.google.com/gemini/answer/13666746)
- [Claude: delete or rename a conversation](https://support.claude.com/en/articles/8230524-delete-or-rename-a-conversation)

## License

[MIT](LICENSE)
