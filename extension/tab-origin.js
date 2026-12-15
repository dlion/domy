const key = tabId => 'origin:' + tabId;

export async function rememberOrigin(tabId, cardId) {
  try {
    if (cardId) await chrome.storage.session.set({[key(tabId)]:cardId});
    else await chrome.storage.session.remove(key(tabId));
  } catch (error) {
    console.warn('DOMY could not record the tab origin',error);
  }
}

export async function tabOrigin(tabId) {
  try {
    const data = await chrome.storage.session.get(key(tabId));
    return data[key(tabId)];
  } catch {
    return undefined;
  }
}
