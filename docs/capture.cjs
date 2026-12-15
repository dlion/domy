const { chromium } = require('playwright');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

(async () => {
  const extension = fs.realpathSync('extension');
  const launch = () => chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: false,
    viewport: { width: 1440, height: 900 },
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
  });
  let context = await launch();
  try {
    const id = crypto.createHash('sha256').update(extension).digest('hex').slice(0,32)
      .replace(/./g, digit => String.fromCharCode(97 + parseInt(digit,16)));
    const page = await context.newPage();
    await page.goto('chrome-extension://' + id + '/index.html');
    await page.evaluate(async () => {
      const {access} = await import('./db.js');
      const {collection, makeCard} = await import('./model.js');
      await access(s => {
        for (const [name,color,links] of [
          ['Reading list','Blu',[['A List Apart','alistapart.com'],['The Go Blog','go.dev/blog'],['Domenico Luciani','domenicoluciani.com']]],
          ['Weekend in Málaga','Ambra',[['Museo Picasso Málaga','museopicassomalaga.org'],['Centre Pompidou Málaga','centrepompidou-malaga.eu']]],
          ['Design references','Rosa',[['Typewolf','typewolf.com'],['Awwwards','awwwards.com']]],
        ]) {
          const c = collection(name);
          c.color = color;
          c.cards = links.map(([title,site]) => makeCard('https://' + site,title));
          s.collections.push(c);
        }
        s.view = 'grid';
        s.next = [s.collections[0].cards[1].id];
      });
    });
    await page.reload();
    await page.getByText('3 collections · 7 saved tabs').waitFor();
    await page.getByRole('button',{name:'Awwwards',exact:true}).waitFor();
    await page.screenshot({path:path.resolve('docs/collections.png')});
    if (process.argv.includes('--test-backup')) {
      const assert = require('node:assert/strict');
      await page.evaluate(async () => {
        const {access} = await import('./db.js');
        const {markCompleted, makeCard} = await import('./model.js');
        await access(s => {
          markCompleted(s,new Set([s.next[0]]),new Date(2000,0,15).getTime());
          const c=s.collections[0], original=c.cards[0];
          original.tags=['reference'];
          s.next.push(original.id);
          s.collections[1].cards.push(makeCard(original.url,'Another copy'));
          s.trash.push({kind:'card',value:c.cards.pop(),index:2,parent:c.id,parentName:c.name});
        });
      });
      await page.evaluate(async () => {
        const {access} = await import('./db.js');
        await access(s => {s.collections[1].parentId=s.collections[0].id;s.collections[1].color='';s.collections[1].cards[0].tags=['culture']});
      });
      await page.reload();
      await page.locator('[data-path="Reading list › Weekend in Málaga"]').waitFor();
      const child=page.locator('.child-collection');
      assert.equal(await child.evaluate(node=>node.style.getPropertyValue('--tint')),
        await page.locator('.collection').first().evaluate(node=>node.style.getPropertyValue('--tint')));
      for(const layout of ['compact','list','card','grid']){
        await page.getByLabel('Layout',{exact:true}).click();
        const name={compact:'Compact',list:'List',card:'Cards',grid:'Grid'}[layout];
        await page.locator('.toolbar-menu[open]').getByRole('button',{name,exact:true}).click();
        await page.locator('.items.'+layout+' .completion-mark').first().waitFor();
        await page.emulateMedia({colorScheme:'dark'});
        await page.screenshot({path:path.resolve('docs/'+layout+'-preview.png')});
      }
      await page.locator('.completion-mark').first().click();
      assert(await page.locator('.item-line[id^="completed-"]:focus').isVisible());
      await page.locator('#nav').getByRole('button',{name:'Collections',exact:true}).click();
      await child.getByRole('button',{name:'Add to Starred',exact:true}).click();
      await page.locator('#nav').getByRole('button',{name:'Starred',exact:true}).click();
      await child.waitFor();
      assert.equal(await page.locator('#content article').count(),1);
      const museum=child.locator('.entry').filter({has:page.getByRole('button',{name:'Museo Picasso Málaga',exact:true})});
      const before=await museum.getByRole('button',{name:'Mark as done',exact:true}).boundingBox();
      await museum.getByRole('button',{name:'Mark as done',exact:true}).click();
      const completed=museum.getByRole('button',{name:'View in Completed',exact:true});
      const after=await completed.boundingBox();
      assert.equal(before.x,after.x);
      await completed.click();
      const history=page.locator('.item-line[id^="completed-"]:focus');
      await history.getByText('#culture',{exact:true}).waitFor();
      assert.match(await history.locator('.meta').textContent(),/Reading list › Weekend in Málaga/);
      assert.equal(await history.evaluate(node=>node.style.getPropertyValue('--tint')),'#4276ac');
      assert(await page.locator('.item-line[id^="completed-"]:focus').getByText('Museo Picasso Málaga').isVisible());
      await page.getByLabel('Completed month').selectOption('2000-01');
      assert.deepEqual(await page.locator('.item-line .item-label strong').allTextContents(),['The Go Blog']);
      await page.getByLabel('Completed month').selectOption('');
      await page.locator('.item-line').filter({hasText:'Museo Picasso Málaga'}).getByRole('button',{name:'Undo completion'}).click();
      await page.locator('.item-line').filter({hasText:'Museo Picasso Málaga'}).waitFor({state:'detached'});
      await page.locator('#nav').getByRole('button',{name:'Collections',exact:true}).click();
      const root=page.locator('article').filter({has:page.getByRole('button',{name:'Reading list',exact:true})});
      await root.locator('summary[aria-label="Collection actions"]').click();
      await root.getByRole('button',{name:'Edit collection',exact:true}).click();
      await page.getByRole('button',{name:'Red',exact:true}).click();
      await page.locator('#editor').getByRole('button',{name:'Save',exact:true}).click();
      await page.waitForFunction(()=>document.querySelector('.child-collection').style.getPropertyValue('--tint')==='#c54d4d');
      const shortcut=page.locator('#shortcuts').getByRole('button',{name:'Weekend in Málaga',exact:true});
      await shortcut.click();
      await page.getByRole('heading',{name:'Reading list › Weekend in Málaga',exact:true}).waitFor();
      assert.equal(await shortcut.getAttribute('aria-pressed'),'true');
      await shortcut.click();
      await page.getByRole('heading',{name:'Collections',exact:true}).waitFor();
      await page.locator('#find').click();
      await page.getByRole('button',{name:'Close search'}).click();
      assert(!(await page.locator('#finder').isVisible()));
      await page.locator('#nav').getByRole('button',{name:'Trash'}).click();
      await page.locator('.trashed-url[href]').first().waitFor();
      await page.locator('#nav').getByRole('button',{name:'Collections',exact:true}).click();
      await page.getByRole('button',{name:'Select tabs',exact:true}).click();
      const completedRow=page.locator('.selectable-entry').filter({has:page.locator('.completion-mark')}).first();
      const doneMark=await completedRow.locator('.completion-mark').boundingBox();
      await page.mouse.click(doneMark.x+doneMark.width/2,doneMark.y+doneMark.height/2);
      assert.equal(await completedRow.getByRole('button',{name:'The Go Blog'}).getAttribute('aria-pressed'),'true');
      const taggedRow=page.locator('.selectable-entry').filter({has:page.locator('.bookmark-tag')}).first();
      const tagMark=await taggedRow.locator('.bookmark-tag').first().boundingBox();
      await page.mouse.click(tagMark.x+tagMark.width/2,tagMark.y+tagMark.height/2);
      assert.equal(await page.locator('#bulk strong').textContent(),'2 selected');
      await page.locator('.filters:not(.toolbar-menu) > summary').click();
      await page.getByLabel('Filter by tag').click();
      await page.keyboard.press('Escape');
      await page.locator('.filters:not(.toolbar-menu) > summary').click();
      await page.locator('#bulk').getByRole('button',{name:'Done',exact:true}).click();
      await root.locator('summary[aria-label="Collection actions"]').click();
      await root.getByRole('button',{name:'Edit collection',exact:true}).click();
      await page.getByLabel('Choose custom color').fill('#3355aa');
      await page.locator('#editor').getByRole('button',{name:'Save',exact:true}).click();
      await page.waitForFunction(()=>document.querySelector('.child-collection').style.getPropertyValue('--tint')==='#3355aa');
      const assertContrast=async(locator,background)=>{
        const ratio=await locator.evaluate(async (node,background)=>{
          const {contrast}=await import('./contrast.js');
          const rgb=value=>value.match(/[0-9.]+/g).slice(0,3).map(Number);
          return contrast(rgb(getComputedStyle(node).color),
            rgb(background ? getComputedStyle(document.querySelector(background)).backgroundColor : getComputedStyle(node).backgroundColor));
        },background);
        assert(ratio>=4.5,'Expected readable text, got ratio '+ratio);
      };
      await root.locator('summary[aria-label="Collection actions"]').click();
      await root.getByRole('button',{name:'Edit collection',exact:true}).click();
      const picker=page.getByLabel('Choose custom color');
      const swatch=page.getByRole('button',{name:'Red',exact:true});
      const [pickerBox,swatchBox]=await Promise.all([picker.boundingBox(),swatch.boundingBox()]);
      assert.equal(pickerBox.width,swatchBox.width);
      assert.equal(pickerBox.height,swatchBox.height);
      const save=page.locator('#editor').getByRole('button',{name:'Save',exact:true});
      for(const scheme of ['light','dark']){
        await page.emulateMedia({colorScheme:scheme});
        for(const color of ['#00ff00','#ffffff','#000000']){
          await picker.fill(color);
          await assertContrast(save);
        }
      }
      await save.click();
      await page.waitForFunction(()=>document.querySelector('.child-collection').style.getPropertyValue('--tint')==='#000000');
      const entry=museum;
      async function openTagEditor(){
        await entry.locator('summary[aria-label="Tab actions"]').click();
        await entry.getByRole('button',{name:'Edit tags',exact:true}).click();
      }
      const tagDialog=page.locator('#editor');
      const tagInput=tagDialog.getByRole('textbox',{name:'Add a tag',exact:true});
      const removeCulture=tagDialog.getByRole('button',{name:'Remove tag culture',exact:true});
      await openTagEditor();
      for(const scheme of ['light','dark']){
        await page.emulateMedia({colorScheme:scheme});
        await assertContrast(tagDialog.locator('.field'),'#editor');
      }
      await removeCulture.click();
      await tagInput.fill('art history');
      await tagInput.press('Enter');
      await tagDialog.getByRole('button',{name:'Remove tag art history',exact:true}).waitFor();
      await tagDialog.getByRole('button',{name:'Cancel',exact:true}).click();
      await openTagEditor();
      await removeCulture.click();
      await tagDialog.getByRole('button',{name:'Add tag reference',exact:true}).click();
      const removeReference=tagDialog.getByRole('button',{name:'Remove tag reference',exact:true});
      await removeReference.waitFor();
      await tagInput.fill('reference');
      await tagInput.press('Enter');
      assert.equal(await removeReference.count(),1);
      await tagInput.fill('art history');
      await tagInput.press('Enter');
      await save.click();
      await entry.getByRole('button',{name:'Filter by art history',exact:true}).waitFor();
      await openTagEditor();
      assert.deepEqual(await tagDialog.locator('.selected-tags button').allTextContents(),['#reference×','#art history×']);
      await tagDialog.getByRole('button',{name:'Cancel',exact:true}).click();
      const imported=await page.evaluate(async () => {
        const {importBookmarks,bookmarkHtml}=await import('./bookmark-files.js');
        const {collection,makeCard}=await import('./model.js');
        const root=collection('Folder <one>'),child=collection('Nested');
        child.parentId=root.id;
        child.cards.push(makeCard('https://example.test/?x=1&y=2','One & two'));
        return importBookmarks(bookmarkHtml([root,child]),'bookmarks.html')
          .flatMap(group=>group.cards.map(card=>[group.name,card.url,card.title]));
      });
      assert.deepEqual(imported,[['Folder <one> › Nested','https://example.test/?x=1&y=2','One & two']]);
      await page.locator('.filters:not(.toolbar-menu)>summary').click();
      await page.getByLabel('Filter by color',{exact:true}).click();
      await page.getByRole('button',{name:'#000000',exact:true}).click();
      await page.getByLabel('Filter, 1 active',{exact:true}).waitFor();
      await page.getByRole('button',{name:'Clear filters ×',exact:true}).click();
      const readState = p => p.evaluate(async () => (await import('./db.js')).access());
      const expected = await readState(page);
      await page.getByText('Tools',{exact:true}).click();
      await page.getByRole('button',{name:'Duplicates',exact:true}).click();
      await page.locator('.dupe-block a[href]').first().waitFor();
      await page.locator('#nav').getByRole('button',{name:'Collections',exact:true}).click();
      await page.getByText('Tools',{exact:true}).click();
      const [htmlDownload]=await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button',{name:'Export bookmarks (HTML)',exact:true}).click()
      ]);
      assert.match(htmlDownload.suggestedFilename(),/\.html$/);
      const download = page.waitForEvent('download');
      await page.getByRole('button',{name:'Export backup (JSON)',exact:true}).click();
      const backup = path.join(process.env.RUNNER_TEMP,'workspace.json');
      await (await download).saveAs(backup);
      await context.close();
      context = await launch();
      const target = await context.newPage();
      await target.goto('chrome-extension://' + id + '/index.html');
      await target.getByText('0 collections · 0 saved tabs').waitFor();
      await target.getByText('Tools',{exact:true}).click();
      const chooser = target.waitForEvent('filechooser');
      await target.getByRole('button',{name:'Restore backup'}).click();
      await (await chooser).setFiles(backup);
      await target.getByRole('button',{name:'Restore',exact:true}).click();
      await target.getByText('3 collections · 7 saved tabs').waitFor();
      assert.deepEqual(await readState(target), expected);
      // Keep a fixture web page active while the toolbar document reads chrome.tabs.
      const site = await context.newPage();
      await site.route('https://example.test/**',route=>route.fulfill({
        contentType:'text/html',body:'<title>Toolbar fixture</title>'
      }));
      await site.goto('https://example.test/article');
      async function openToolbar(activeSite=site) {
        const popup = await context.newPage();
        await activeSite.bringToFront();
        await popup.goto('chrome-extension://' + id + '/popup.html');
        await popup.getByRole('heading',{name:'Toolbar fixture'}).waitFor();
        return popup;
      }
      const popup = await openToolbar();
      assert.equal(await popup.locator('#destination option').filter({hasText:'Reading list › Weekend in Málaga'}).count(),1);
      assert(await popup.locator('#modes').isHidden());
      await popup.getByLabel('Collection',{exact:true}).selectOption('');
      await popup.getByLabel('New collection name').fill('From toolbar');
      await popup.getByText('Add tags',{exact:true}).click();
      await popup.getByRole('button',{name:'reference',exact:true}).click();
      assert.equal(await popup.getByRole('checkbox').count(),0);
      await popup.getByRole('button',{name:'Create collection & save'}).click();
      await target.getByText('4 collections · 8 saved tabs').waitFor();
      const saved = await readState(target);
      const group = saved.collections.find(c=>c.name==='From toolbar');
      assert.deepEqual(group.cards[0].tags,['reference']);
      assert(!saved.next.includes(group.cards[0].id));
      const reopened = await openToolbar();
      await reopened.getByRole('heading',{name:'Already saved in'}).waitFor();
      await reopened.locator('#copies').getByText('#reference',{exact:true}).waitFor();
      assert.equal(await reopened.getByRole('checkbox').count(),0);
      assert(await reopened.locator('#modes').isHidden());
      assert(await reopened.locator('#save').isEnabled());
      assert.equal(await reopened.locator('#destination option').filter({hasText:'From toolbar'}).count(),0);
      assert.notEqual(await reopened.locator('#destination').inputValue(),'');
      await target.evaluate(async cardId=>{
        const {access} = await import('./db.js');
        await access(s=>s.reminders.push({kind:'card',targetId:cardId,id:'popup-test',dueAt:Date.now()+3600000,snoozes:1}));
      },group.cards[0].id);
      await target.bringToFront();
      const opened = context.waitForEvent('page');
      await target.locator('#content .bookmark-title').filter({hasText:'Toolbar fixture'}).click();
      const fromCollection = await opened;
      // A tab created by the extension may start its request before Playwright attaches.
      await target.waitForFunction(async cardId=>{
        const [active] = await chrome.tabs.query({currentWindow:true,active:true});
        const key = 'origin:'+active.id;
        return (await chrome.storage.session.get(key))[key] === cardId;
      },group.cards[0].id);
      await fromCollection.route('https://example.test/**',route=>route.fulfill({
        contentType:'text/html',body:'<title>Toolbar fixture</title>'
      }));
      await fromCollection.goto('https://example.test/unrelated-path?chapter=3');
      const advance = await openToolbar(fromCollection);
      await advance.getByRole('heading',{name:'Opened from'}).waitFor();
      await advance.locator('.replace-row[aria-pressed=true]').getByText('From toolbar',{exact:true}).waitFor();
      await advance.locator('#reminder-note').waitFor();
      assert.equal(await advance.locator('.replace-row').count(),1);
      assert(await advance.locator('#lookup').isHidden());
      await advance.getByRole('button',{name:'Choose another link'}).click();
      assert(await advance.locator('#update').isDisabled());
      await advance.getByLabel('Find a saved link').fill('alistapart.com');
      await advance.locator('.replace-row').filter({hasText:'A List Apart'}).first().waitFor();
      await advance.getByRole('button',{name:'Back to original link'}).click();
      await advance.locator('#reminder-note').waitFor();
      assert.equal((await readState(target)).collections.find(c=>c.id===group.id).cards[0].url,'https://example.test/article');
      await advance.getByLabel('Update page title').uncheck();
      await advance.getByRole('button',{name:'Update link',exact:true}).click();
      await advance.getByRole('button',{name:'Undo',exact:true}).waitFor();
      const changed = await readState(target);
      assert(!changed.reminders.some(r=>r.id==='popup-test'));
      const updated = changed.collections.find(c=>c.id===group.id);
      assert.equal(updated.cards.length,1);
      assert.equal(updated.cards[0].id,group.cards[0].id);
      assert.equal(updated.cards[0].url,'https://example.test/unrelated-path?chapter=3');
      assert.deepEqual(updated.cards[0].tags,['reference']);
      await advance.getByRole('button',{name:'Undo',exact:true}).click();
      await advance.getByText('Previous link restored.').waitFor();
      const restored = await readState(target);
      assert(restored.reminders.some(r=>r.id==='popup-test' && r.snoozes===1));
      assert.equal(restored.collections.find(c=>c.id===group.id).cards[0].url,'https://example.test/article');
      await advance.close();
      await fromCollection.close();
      await target.evaluate(async ()=>{
        const {access} = await import('./db.js');
        const {makeCard} = await import('./model.js');
        await access(s=>{
          s.reminders=s.reminders.filter(r=>r.id!=='popup-test');
          for(let index=0;index<6;index++)
            s.collections[0].cards.push(makeCard('https://example.test/extra/'+index,'Extra '+index));
        });
      });
      const independent = await context.newPage();
      await independent.route('https://example.test/**',route=>route.fulfill({
        contentType:'text/html',body:'<title>Toolbar fixture</title>'
      }));
      await independent.goto('https://example.test/new');
      const manual = await openToolbar(independent);
      await manual.locator('#new-mode[aria-pressed=true]').waitFor();
      await manual.getByRole('button',{name:'Update existing'}).click();
      await manual.getByRole('heading',{name:'From this website'}).waitFor();
      assert(await manual.locator('#update').isDisabled());
      assert.equal(await manual.locator('.replace-row').count(),3);
      await manual.getByRole('button',{name:'Show 3 more'}).click();
      assert.equal(await manual.locator('.replace-row').count(),6);
      await manual.getByRole('button',{name:'Show 1 more'}).click();
      assert.equal(await manual.locator('.replace-row').count(),7);
      assert(await manual.locator('#more').isHidden());
      assert.equal(await manual.locator('.replace-row').filter({hasText:'alistapart.com'}).count(),0);
      await manual.getByLabel('Find a saved link').fill('alistapart.com');
      await manual.locator('.replace-row').first().click();
      await manual.getByLabel('Find a saved link').clear();
      assert(await manual.locator('#update').isDisabled());
      assert.equal(await manual.locator('.replace-row').count(),3);
      await manual.getByLabel('Find a saved link').fill('From toolbar');
      await manual.locator('.replace-row').click();
      await manual.getByRole('button',{name:'Update link',exact:true}).click();
      await manual.getByRole('button',{name:'Undo',exact:true}).waitFor();
      await manual.close();
      await independent.close();
      await target.evaluate(async ()=>{
        const {access} = await import('./db.js');
        await access(s=>{s.collections[0].cards=s.collections[0].cards.filter(card=>!card.url.startsWith('https://example.test/extra/'))});
      });
      await site.goto('https://example.test/article');
      await target.bringToFront();
      const parent = target.locator('article').filter({has:target.getByRole('button',{name:'From toolbar',exact:true})});
      await parent.getByRole('button',{name:'New subcollection'}).click();
      await target.getByPlaceholder('Collection name').fill('Programming');
      await target.locator('#editor').getByRole('button',{name:'Save',exact:true}).click();
      const pathLabel = target.locator('[data-path="From toolbar › Programming"]');
      await pathLabel.waitFor();
      await pathLabel.locator('summary[aria-label="Collection actions"]').click();
      assert.equal(await pathLabel.getByRole('button',{name:/Open .*tabs/}).count(),0);
      await pathLabel.locator('summary[aria-label="Collection actions"]').click();
      await parent.locator('summary[aria-label="Collection actions"]').click();
      await parent.locator('.group-head').getByRole('button',{name:'Move to Trash',exact:true}).click();
      const confirmation=target.locator('#editor');
      await confirmation.getByRole('heading',{name:'Move collection to Trash?'}).waitFor();
      await confirmation.getByRole('button',{name:'Cancel',exact:true}).click();
      assert(await pathLabel.isVisible());
      await parent.locator('summary[aria-label="Collection actions"]').click();
      await parent.locator('.group-head').getByRole('button',{name:'Move to Trash',exact:true}).click();
      await confirmation.getByRole('button',{name:'Move to Trash',exact:true}).click();
      await pathLabel.waitFor({state:'detached'});
      await target.locator('#nav').getByRole('button',{name:'Trash'}).click();
      await target.locator('.item-line').filter({hasText:'From toolbar'}).getByRole('button',{name:'Restore',exact:true}).click();
      await target.locator('#nav').getByRole('button',{name:'Collections'}).click();
      await pathLabel.waitFor();
      const duplicate=await context.newPage();
      await duplicate.route('https://example.test/**',route=>route.fulfill({
        contentType:'text/html',body:'<title>Toolbar fixture copy</title>'
      }));
      await duplicate.goto('https://example.test/article');
      await target.bringToFront();
      await target.locator('#open .open-copies').filter({hasText:'×2'}).waitFor();
      assert.equal(await target.locator('#open .live').count(),1);
      await target.evaluate(async ()=>{
        const {access}=await import('./db.js');
        const {collection,makeCard}=await import('./model.js');
        await access(s=>{
          const single=collection('Manual order');
          single.star=true;
          single.cards=[makeCard('https://example.test/first','First')];
          s.collections=[single];
          s.view='list';
        });
      });
      await target.reload();
      await target.locator('#nav').getByRole('button',{name:'Starred',exact:true}).click();
      const entries=target.locator('#content .entry');
      await entries.first().waitFor();
      assert.equal(await target.locator('#content .move-grip').count(),0);
      await target.evaluate(async ()=>{
        const {access}=await import('./db.js');
        const {makeCard}=await import('./model.js');
        await access(s=>s.collections[0].cards.push(makeCard('https://example.test/second','Second')));
      });
      await target.reload();
      await target.locator('#nav').getByRole('button',{name:'Starred',exact:true}).click();
      async function dragBetween(source,destination,x,y){
        const src=await source.boundingBox(),dst=await destination.boundingBox();
        await target.mouse.move(src.x+src.width/2,src.y+src.height/2);
        await target.mouse.down();
        await target.mouse.move(dst.x+x,dst.y+y,{steps:10});
        await target.mouse.move(dst.x+x+1,dst.y+y);
        await target.mouse.up();
      }
      const first=entries.filter({has:target.getByRole('button',{name:'First',exact:true})});
      const second=entries.filter({has:target.getByRole('button',{name:'Second',exact:true})});
      const box=await second.boundingBox();
      await dragBetween(first.locator('.move-grip'),second,45,box.height-6);
      await target.waitForFunction(()=>document.querySelector('#content .bookmark-title')?.textContent==='Second');
      assert.deepEqual((await readState(target)).collections[0].cards.map(card=>card.title),['Second','First']);
      const layout=target.getByLabel('Layout',{exact:true});
      await layout.click();
      await target.locator('.toolbar-menu[open]').getByRole('button',{name:'Grid',exact:true}).click();
      await target.locator('.items.grid').waitFor();
      const gridTarget=await second.boundingBox();
      await dragBetween(first.locator('.move-grip'),second,10,gridTarget.height/2);
      await target.waitForFunction(()=>document.querySelector('#content .bookmark-title')?.textContent==='First');
      await target.reload();
      await target.locator('#content .bookmark-title').first().waitFor();
      assert.deepEqual(await target.locator('#content .bookmark-title').allTextContents(),['First','Second']);
      const future=await target.evaluate(async ()=>{
        const {localDateParts}=await import('./reminders.js');
        return Array.from({length:7},(_,i)=>{
          const day=new Date();
          day.setDate(day.getDate()+i+1);
          return localDateParts(day).date;
        });
      });
      const firstLink=target.locator('.entry').filter({has:target.getByRole('button',{name:'First',exact:true})});
      const editor=target.locator('#editor');
      await firstLink.locator('summary[aria-label="Tab actions"]').click();
      await firstLink.getByRole('button',{name:'Set reminder…'}).click();
      assert.equal(await editor.getByLabel('Time',{exact:true}).inputValue(),'');
      const dayInput=editor.getByLabel('Date',{exact:true}),timeInput=editor.getByLabel('Time',{exact:true});
      const {today,earliest}=await target.evaluate(async ()=>{
        const {earliestReminderMinute,localDateParts}=await import('./reminders.js');
        return {today:localDateParts(new Date()).date,earliest:earliestReminderMinute()};
      });
      assert.equal(await dayInput.getAttribute('min'),earliest.date);
      if(earliest.date===today){
        await dayInput.fill(today);
        await timeInput.fill('00:00');
        assert.equal(await timeInput.evaluate(input=>input.validity.rangeUnderflow),true);
      }
      await editor.getByLabel('Date',{exact:true}).fill(future[0]);
      assert.equal(await timeInput.getAttribute('min')||'','');
      await timeInput.fill('08:30');
      await editor.getByRole('button',{name:'Save',exact:true}).click();
      await firstLink.getByRole('button',{name:'View reminder',exact:true}).waitFor();
      await target.waitForFunction(async ()=>Boolean(await chrome.alarms.get('domy-reminders')));
      await target.locator('.group-head summary[aria-label="Collection actions"]').click();
      await target.locator('.group-head').getByRole('button',{name:'Set reminder…'}).click();
      assert.equal(await editor.getByLabel('Time',{exact:true}).inputValue(),'08:30');
      assert.equal(await editor.getByLabel('Date',{exact:true}).inputValue(),'');
      await editor.getByLabel('Date',{exact:true}).fill(future[1]);
      await editor.getByRole('button',{name:'Save',exact:true}).click();
      await firstLink.getByRole('button',{name:'View reminder',exact:true}).click();
      await target.getByText('0 overdue · 2 upcoming',{exact:true}).waitFor();
      await target.waitForFunction(()=>document.activeElement?.classList.contains('reminder-row')&&document.activeElement.textContent.includes('First'));
      const scheduled=target.locator('.reminder-row').filter({has:target.getByText('First',{exact:true})});
      const reminderId=await scheduled.getAttribute('data-reminder');
      for(let index=1;index<=4;index++){
        await scheduled.getByRole('button',{name:'Edit',exact:true}).click();
        await editor.getByLabel('Date',{exact:true}).fill(future[index]);
        await editor.getByRole('button',{name:'Save',exact:true}).click();
        if(index===4)await editor.getByRole('button',{name:'Yes, keep reminder'}).click();
        await scheduled.getByText(new RegExp('Postponed '+index+' time')).waitFor();
      }
      const deepLink=await context.newPage();
      await deepLink.goto('chrome-extension://'+id+'/index.html?reminder='+encodeURIComponent(reminderId));
      await deepLink.getByRole('heading',{name:'Manual order',exact:true}).waitFor();
      assert.equal(await deepLink.locator(':focus').textContent(),'First');
      await deepLink.close();
      await target.bringToFront();
      await scheduled.getByRole('button',{name:'Edit',exact:true}).click();
      await editor.getByLabel('Date',{exact:true}).fill(future[5]);
      await editor.getByRole('button',{name:'Save',exact:true}).click();
      await editor.getByRole('button',{name:'No, remove reminder'}).click();
      await scheduled.waitFor({state:'detached'});
      await target.evaluate(async ()=>{
        const {access}=await import('./db.js');
        await access(s=>{s.reminders[0].dueAt=Date.now()-1});
        await chrome.runtime.sendMessage({type:'sync-reminders'});
      });
      await target.getByText('1 overdue · 0 upcoming',{exact:true}).waitFor();
      const overdue=target.locator('.reminder-overdue');
      await overdue.locator('.overdue-badge').filter({hasText:'Overdue'}).waitFor();
      assert((await readState(target)).reminders[0].processedAt);
      assert(['sent','blocked','failed'].includes((await readState(target)).reminders[0].delivery));
      await target.getByRole('button',{name:'Test notification',exact:true}).click();
      await target.locator('#tools [role=status]').getByText(/Brave/).waitFor();
      await target.locator('#nav').getByRole('button',{name:'Collections',exact:true}).click();
      assert.equal(await target.locator('.group-head .reminder-indicator').count(),0);
      await target.locator('.group-head summary[aria-label="Collection actions"]').click();
      await target.locator('.group-head').getByRole('button',{name:'Set reminder…'}).click();
      assert.equal(await editor.getByLabel('Date',{exact:true}).inputValue(),'');
      await editor.getByLabel('Date',{exact:true}).fill(future[0]);
      await editor.getByRole('button',{name:'Save',exact:true}).click();
      await target.locator('.group-head .reminder-indicator').waitFor();
      assert.equal((await readState(target)).reminders[0].snoozes,0);

      const [extraPage,extraWindow]=await Promise.all([
        context.waitForEvent('page'),
        target.evaluate(async ()=>{
          const window=await chrome.windows.create({url:'about:blank',focused:false});
          return window.id;
        })
      ]);
      await extraPage.route('https://example.test/other-window',route=>route.fulfill({
        contentType:'text/html',body:'<title>Other window fixture</title>'
      }));
      await extraPage.goto('https://example.test/other-window');
      await target.bringToFront();
      const scope=target.getByLabel('Open tabs scope');
      assert.equal(await scope.inputValue(),'all');
      const otherTab=target.locator('#open .window-tabs').filter({hasText:'Other window fixture'});
      await otherTab.waitFor();
      await scope.selectOption('current');
      await otherTab.waitFor({state:'detached'});
      await scope.selectOption('window:'+extraWindow);
      await otherTab.waitFor();
      assert.equal(await target.locator('#open .window-tabs').count(),1);
      await otherTab.locator('.live').click();
      await target.getByRole('button',{name:'Other window fixture',exact:true}).waitFor();
      await target.evaluate(id=>chrome.windows.remove(id),extraWindow);
      await target.waitForFunction(()=>document.querySelector('#window-scope').value==='all');





    }
  } finally {
    await context.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
