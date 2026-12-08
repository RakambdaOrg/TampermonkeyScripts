// ==UserScript==
// @name         Auchan Cookies
// @namespace    fr.mrcraftcod
// @version      1.2
// @description  Copy the cookies of your Auchan session as the cookie file of the HomeTasks activateAuchanVouchers task
// @author       MrCraftCod
// @match        https://compte.auchan.fr/auth/realms/auchan.fr/*
// @match        https://www.auchan.fr/*
// @grant        GM_registerMenuCommand
// @grant        GM_setClipboard
// @grant        GM_cookie
// @updateURL    https://raw.githubusercontent.com/RakambdaOrg/TampermonkeyScripts/master/AuchanCookies/AuchanCookies.user.js
// @downloadURL  https://raw.githubusercontent.com/RakambdaOrg/TampermonkeyScripts/master/AuchanCookies/AuchanCookies.user.js
// ==/UserScript==

(function() {
    'use strict';
    GM_registerMenuCommand('Copy Auchan cookie file', copyCookieFile);
})();

const COOKIE_URLS = ['https://compte.auchan.fr/auth/realms/auchan.fr/', 'https://www.auchan.fr/'];

function listCookies(url){
    return new Promise((resolve, reject) => GM_cookie.list({url}, (cookies, error) => error ? reject(error) : resolve(cookies)));
}

async function copyCookieFile(){
    // GM_cookie only reads the cookies of the URLs the script matches (see @match), HttpOnly ones included; Tampermonkey also needs Settings > Security > Allow scripts to access cookies: All
    if(typeof GM_cookie !== 'undefined'){
        const cookies = (await Promise.all(COOKIE_URLS.map(listCookies))).flat();
        if(!cookies.some(c => c.name === 'KEYCLOAK_IDENTITY') || !cookies.some(c => c.name === 'KEYCLOAK_SESSION')){
            alert('Missing KEYCLOAK_IDENTITY or KEYCLOAK_SESSION: sign in on auchan.fr with "Se souvenir de moi" first, and allow cookie access "All" if your extension asks');
            return;
        }
        GM_setClipboard(JSON.stringify(cookies, null, 2), 'text');
        alert(`${cookies.length} cookies copied, save them as the cookieFile of activateAuchanVouchers`);
        return;
    }
    // KEYCLOAK_IDENTITY is HttpOnly: without GM_cookie nothing can read it, so it is pasted from the browser's cookie list
    const identity = prompt('KEYCLOAK_IDENTITY value (DevTools > Application/Storage > Cookies > https://compte.auchan.fr)');
    const session = document.cookie.split('; ').find(c => c.startsWith('KEYCLOAK_SESSION='))?.slice('KEYCLOAK_SESSION='.length);
    if(!identity || !session){
        alert('Missing KEYCLOAK_IDENTITY or KEYCLOAK_SESSION: sign in on auchan.fr with "Se souvenir de moi" first, and stay on this page');
        return;
    }
    const cookie = (name, value) => ({name, value, domain: 'compte.auchan.fr', path: '/auth/realms/auchan.fr/'});
    GM_setClipboard(JSON.stringify([cookie('KEYCLOAK_IDENTITY', identity.trim()), cookie('KEYCLOAK_SESSION', session)], null, 2), 'text');
    alert('Cookie file copied, save it as the cookieFile of activateAuchanVouchers');
}
