# DOMY

DOMY turns the new tab page in Brave into a personal collection of saved links. Drag an open tab into a collection, save a whole window, or reopen a collection when you return to a project. Your workspace is stored locally in your browser profile.

![DOMY in Grid view with three collections of saved links](docs/collections.png)

## Install

1. Download the DOMY ZIP from the [latest release](https://github.com/dlion/domy/releases/latest) and extract it to a folder you plan to keep.
2. Open `brave://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select the extracted directory containing **manifest.json**.
4. Open a new tab. Use **New collection** to create your first collection, then drag a page from **Open tabs** into it.

If you install from a Git clone, select the **extension** directory instead.

If you already use DOMY from another folder, export your backup first. After loading the clone, use **Tools → Restore backup** to bring your workspace across.

## Update

For a Git installation, run `git pull --ff-only` in the clone and open a new tab. For a ZIP installation, export a backup and replace the extension files in the same folder. Open a new tab, or click **Reload** on the extension in Brave. When switching folders, export a fresh backup before switching, restore it into the new installation and verify your collections before disabling the old copy.

## Save from the toolbar

Pin DOMY from the browser’s Extensions menu. On any web page, click its checkmark icon, choose a collection and save. Expand **Add tags** if needed. Use the checkmark on a saved link to mark it as done. Reopening the popup shows where that URL is already saved.

If the current URL is already saved, the popup only offers to save it in another collection. On a new page in a tab opened or saved through DOMY, **Update existing** suggests the original link. Use **Choose another link** to see alternatives.

Without a known origin, **Update existing** appears only when there are saved links on the same hostname. The picker shows three suggestions at a time. Use **Show more** to expand the list or type a title, URL or collection name to search across all sites.

Uncheck **Update page title** to keep your own title. Click **Update link** to confirm. Position, tags and notes stay with the link. Its previous reminder is removed and previous completions stay in history. **Undo** restores the old link and reminder while the popup is open.

DOMY uses the storage permission to remember tab associations locally for the browser session. Closing the tab clears its association. Navigating alone never updates a bookmark.

## Organize your links

- Choose **New subcollection** beside a top-level collection. Both levels can hold links. Use **Edit collection → Parent collection** to move a leaf collection. Opening a collection opens its direct links. Moving it to Trash and restoring it includes its subcollections. DOMY 0.7 reads earlier backups and exports version 2 backups.
- Choose Grid, Cards, List or Compact and filter by tag or collection color.
- Use the drag handle to move a saved link. Click its title to open it.
- Press **/** to search saved titles and URLs, or switch the search to collections.
- Star a collection to find it under **Starred**. Select **Done** on a saved link to jump to its completion record.
- Open **Completed** to browse the links you have marked as done. Filter by month or undo a completion.
- Review duplicate URLs across collections and restore deleted items from Trash.

## Run the behavior tests

With Node.js 22.12 or newer, run `node --test tests/*.mjs` from the repository root. The scenarios exercise the same model used by the extension.

Created by [Domenico Luciani](https://domenicoluciani.com). Released under the [MIT License](LICENSE).

### Open tabs

Use **All windows** to save or drag web tabs from any open browser window. Each window has its own save and close actions. Select **Current window** or a numbered window to see only its tabs.

### Reminders

Choose **Set reminder…** from a link or collection menu. DOMY remembers your last chosen time. **Reminders** lists upcoming and due items, lets you edit or remove them, and shows the number of postponements. From the fourth postponement onward, DOMY asks if you still want the reminder. Clicking a reminder shows the saved item inside DOMY.

Reminders work locally. Brave can catch up on reminders when it restarts or wakes. Overdue reminders show a highlighted row and a count in the sidebar. Use **Test notification** in Reminders to check whether Brave accepts a desktop notification. On Mac, **macOS notification settings** opens the system settings for notifications. Select Brave and enable **Play sound for notification** if you want a sound. Items in Trash keep their reminder paused until restored.

### Bookmark files

Open **Tools → Import bookmarks** to add Toby v3 JSON, browser bookmarks HTML, CSV or a JSON array of links. CSV needs a `url` column. CSV and generic JSON also accept `title`, `collection`, `note` and `tags`. HTML imports group links by folder path.

Use **Export bookmarks (HTML)** for browsers and Toby. Use **Export backup (JSON)** and **Restore backup** to transfer a complete DOMY workspace, including settings, tags, completion history and Trash.
