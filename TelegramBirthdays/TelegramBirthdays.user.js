// ==UserScript==
// @name         Telegram Birthdays
// @namespace    fr.mrcraftcod
// @version      0.8
// @description  Export the birthdays, usernames, profile pictures and stories of your Telegram contacts to a folder
// @author       MrCraftCod
// @match        https://web.telegram.org/k/*
// @grant        GM_registerMenuCommand
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        unsafeWindow
// @updateURL    https://raw.githubusercontent.com/RakambdaOrg/TampermonkeyScripts/master/TelegramBirthdays/TelegramBirthdays.user.js
// @downloadURL  https://raw.githubusercontent.com/RakambdaOrg/TampermonkeyScripts/master/TelegramBirthdays/TelegramBirthdays.user.js
// ==/UserScript==

(function() {
    'use strict';
    GM_registerMenuCommand('Export contacts birthdays', () => exportBirthdays(false));
    GM_registerMenuCommand('Export contacts birthdays (full refresh)', () => exportBirthdays(true));
    GM_registerMenuCommand('Stop export', () => stopRequested = true);
})();

const DELAY_MS = 1000;
// What was exported for each contact, keyed by user id: {birthday, photoId, storiesMaxId}.
// Kept across runs so contacts whose profile photo and stories did not change are skipped.
const STATE_KEY = 'contacts';
// When off, only the current profile picture, the active stories and the birthday are exported
const HISTORY_KEY = 'history';
let stopRequested = false;

function registerHistoryToggle(){
    const history = GM_getValue(HISTORY_KEY, true);
    // Registering again with the same id updates the menu caption
    GM_registerMenuCommand(`Past data (all profile pictures, pinned stories): ${history ? 'ON' : 'OFF'}`, () => {
        GM_setValue(HISTORY_KEY, !history);
        registerHistoryToggle();
    }, {id: 'toggleHistory', autoClose: false});
}

function sleep(ms){
    return new Promise(resolve => setTimeout(resolve, ms));
}

// Telegram WebK exposes its MTProto client on window.rootScope
function managers(){
    return unsafeWindow.rootScope.managers;
}

async function withFloodRetry(call){
    for(;;){
        try{
            return await call();
        }
        catch(e){
            const wait = /FLOOD_WAIT_(\d+)/.exec(e && e.type);
            if(!wait)
                throw e;
            console.log(`[TelegramBirthdays] Flood wait ${wait[1]}s`);
            await sleep((+wait[1] + 1) * 1000);
        }
    }
}

function invoke(method, params){
    return withFloodRetry(() => managers().apiManager.invokeApi(method, params));
}

async function exportBirthdays(refresh){
    if(!unsafeWindow.rootScope || !unsafeWindow.rootScope.managers){
        alert('Telegram is not loaded yet');
        return;
    }
    const folder = await pickFolder();
    if(!folder)
        return;
    stopRequested = false;
    // Previous versions only kept an unfinished run's progress, in another format
    GM_deleteValue('progress');
    const state = GM_getValue(STATE_KEY, {});
    const history = GM_getValue(HISTORY_KEY, true);
    // The contact list is a single call and already holds names, phones, usernames and the ids of the current photo and latest story
    const contacts = await invoke('contacts.getContacts', {hash: '0'});
    const users = contacts.users.filter(u => u._ === 'user');
    const bar = createProgressBar(users.length);
    let updated = 0;
    try{
        for(let i = 0; i < users.length && !stopRequested; i++){
            const user = users[i];
            bar.update(i + 1);
            const known = state[user.id];
            const photoId = user.photo && user.photo.photo_id ? String(user.photo.photo_id) : null;
            const storiesMaxId = user.stories_max_id && user.stories_max_id.max_id || 0;
            // A contact exported without past data is fetched again once past data is enabled
            if(!refresh && known && known.photoId === photoId && known.storiesMaxId === storiesMaxId && (known.history || !history))
                continue;
            const inputUser = {_: 'inputUser', user_id: user.id, access_hash: user.access_hash};
            const full = await invoke('users.getFullUser', {id: inputUser});
            const userFolder = await getUserFolder(folder, user);
            const failures = await exportProfilePhotos(userFolder, inputUser, history)
                + await exportStories(userFolder, {_: 'inputPeerUser', user_id: user.id, access_hash: user.access_hash}, history);
            const birthday = full.full_user.birthday;
            // A contact with failed files is not saved, so the next run retries the missing files
            if(!failures){
                state[user.id] = {
                    birthday: birthday ? [birthday.year, birthday.month, birthday.day].filter(Boolean).map(n => String(n).padStart(2, '0')).join('-') : '',
                    photoId,
                    storiesMaxId,
                    history,
                };
                GM_setValue(STATE_KEY, state);
            }
            updated++;
            await sleep(DELAY_MS);
        }
    }
    finally{
        bar.remove();
        const exported = users.filter(u => state[u.id]);
        const rows = exported.map(user => {
            const usernames = [user.username, ...(user.usernames || []).map(u => u.username)].filter(Boolean);
            return [
                [user.first_name, user.last_name].filter(Boolean).join(' '),
                user.phone ? '+' + user.phone : '',
                [...new Set(usernames)].join(' '),
                state[user.id].birthday,
            ];
        });
        await writeFile(folder, 'telegram_birthdays.csv', new Blob([toCsv([['name', 'phone', 'username', 'birthday'], ...rows])], {type: 'text/csv'}));
        if(exported.length === users.length)
            alert(`Export done: ${users.length} contacts, ${updated} fetched, the others were unchanged`);
        else
            alert(`Export stopped at ${exported.length}/${users.length} contacts, run it again on the same folder to resume`);
    }
}

async function exportProfilePhotos(folder, inputUser, history){
    let failures = 0;
    for(let offset = 0; ;){
        const page = await invoke('photos.getUserPhotos', {user_id: inputUser, offset, limit: history ? 100 : 1, max_id: '0'});
        for(const photo of page.photos)
            failures += await savePhoto(folder, `profile_${photo.date}_${photo.id}`, photo);
        offset += page.photos.length;
        if(!history || !page.photos.length || page._ === 'photos.photos' || offset >= page.count)
            return failures;
    }
}

async function exportStories(folder, inputPeer, history){
    const active = await invoke('stories.getPeerStories', {peer: inputPeer});
    const stories = [...active.stories.stories];
    for(let offsetId = 0; history;){
        const page = await invoke('stories.getPinnedStories', {peer: inputPeer, offset_id: offsetId, limit: 100});
        stories.push(...page.stories);
        const lastId = page.stories.length ? page.stories[page.stories.length - 1].id : offsetId;
        if(lastId === offsetId)
            break;
        offsetId = lastId;
    }
    let failures = 0;
    const seen = new Set();
    for(const story of stories){
        // Active and pinned lists overlap, and skipped items carry no media
        if(story._ !== 'storyItem' || seen.has(story.id))
            continue;
        seen.add(story.id);
        const name = `story_${story.date}_${story.id}`;
        if(story.media._ === 'messageMediaPhoto' && story.media.photo)
            failures += await savePhoto(folder, name, story.media.photo);
        else if(story.media._ === 'messageMediaDocument' && story.media.document)
            failures += await saveDocument(folder, name, story.media.document);
    }
    return failures;
}

function largest(sizes){
    return sizes.reduce((best, size) => size.w * size.h > best.w * best.h ? size : best);
}

async function savePhoto(folder, name, photo){
    const location = {_: 'inputPhotoFileLocation', id: photo.id, access_hash: photo.access_hash, file_reference: photo.file_reference};
    const sizes = (photo.sizes || []).filter(s => s._ === 'photoSize' || s._ === 'photoSizeProgressive');
    if(!sizes.length)
        return 0;
    const size = largest(sizes);
    let failures = await saveFile(folder, name + '.jpg', {
        dcId: photo.dc_id,
        location: {...location, thumb_size: size.type},
        size: size.size ?? Math.max(...size.sizes),
        mimeType: 'image/jpeg',
    });
    // Animated profile pictures also have a video version
    const videos = (photo.video_sizes || []).filter(s => s._ === 'videoSize');
    if(videos.length){
        const video = largest(videos);
        failures += await saveFile(folder, name + '.mp4', {dcId: photo.dc_id, location: {...location, thumb_size: video.type}, size: video.size, mimeType: 'video/mp4'});
    }
    return failures;
}

function saveDocument(folder, name, doc){
    const extension = (doc.mime_type || '').split('/')[1] || 'bin';
    return saveFile(folder, `${name}.${extension}`, {
        dcId: doc.dc_id,
        location: {_: 'inputDocumentFileLocation', id: doc.id, access_hash: doc.access_hash, file_reference: doc.file_reference, thumb_size: ''},
        size: doc.size,
        mimeType: doc.mime_type,
    });
}

// Returns the number of failures (0 or 1) so one bad file does not abort the whole export
async function saveFile(folder, fileName, downloadOptions){
    try{
        await folder.getFileHandle(fileName);
        return 0;
    }
    catch(e){
        // Not downloaded yet
    }
    try{
        const blob = await withFloodRetry(() => managers().apiFileManager.download(downloadOptions));
        await writeFile(folder, fileName, blob);
        return 0;
    }
    catch(e){
        console.warn(`[TelegramBirthdays] Failed to download ${fileName}`, e);
        return 1;
    }
}

async function writeFile(folder, fileName, blob){
    const writable = await (await folder.getFileHandle(fileName, {create: true})).createWritable();
    await writable.write(blob);
    await writable.close();
}

async function getUserFolder(folder, user){
    const name = [user.first_name, user.last_name].filter(Boolean).join(' ');
    // Chrome also rejects invisible Unicode characters (\p{C}, e.g. the zero-width joiner inside emojis) and ~
    const folderName = `${name}_${user.id}`.replace(/[<>:"/\\|?*~\p{C}]/gu, '_').trim();
    try{
        return await folder.getDirectoryHandle(folderName, {create: true});
    }
    catch(e){
        console.warn(`[TelegramBirthdays] Folder name "${folderName}" not allowed, using the user id`, e);
        return folder.getDirectoryHandle(String(user.id), {create: true});
    }
}

// The folder picker needs a click on the page itself, a click in the Tampermonkey menu does not count
function pickFolder(){
    return new Promise(resolve => {
        const container = createOverlay();
        const choose = document.createElement('button');
        choose.textContent = 'Choose export folder';
        choose.onclick = async () => {
            container.remove();
            try{
                resolve(await unsafeWindow.showDirectoryPicker({mode: 'readwrite'}));
            }
            catch(e){
                resolve(null);
            }
        };
        const cancel = document.createElement('button');
        cancel.textContent = 'Cancel';
        cancel.onclick = () => {
            container.remove();
            resolve(null);
        };
        container.append(choose, cancel);
    });
}

function createOverlay(){
    const container = document.createElement('div');
    container.style.cssText = 'position:fixed;bottom:16px;right:16px;z-index:9999;padding:8px 12px;border-radius:8px;background:#212121;color:#fff;font:13px sans-serif;display:flex;align-items:center;gap:8px;';
    document.body.append(container);
    return container;
}

function createProgressBar(total){
    const container = createOverlay();
    const label = document.createElement('span');
    const progress = document.createElement('progress');
    progress.max = total;
    const stop = document.createElement('button');
    stop.textContent = 'Stop';
    stop.onclick = () => stopRequested = true;
    container.append('Birthdays', progress, label, stop);
    return {
        update(done){
            progress.value = done;
            label.textContent = `${done}/${total}`;
        },
        remove: () => container.remove(),
    };
}

function toCsv(rows){
    return rows.map(row => row.map(v => '"' + String(v).replace(/"/g, '""') + '"').join(',')).join('\n');
}

// After the const declarations above: calling it from the top block hits their temporal dead zone
registerHistoryToggle();
