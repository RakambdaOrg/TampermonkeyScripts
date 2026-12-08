// ==UserScript==
// @name         Auchan Cookies
// @namespace    fr.mrcraftcod
// @version      1.0
// @description  Copy the Keycloak cookies of your Auchan session as the cookie file of the HomeTasks activateAuchanVouchers task
// @author       MrCraftCod
// @match        https://compte.auchan.fr/auth/realms/auchan.fr/*
// @grant        GM_registerMenuCommand
// @grant        GM_setClipboard
// @updateURL    https://raw.githubusercontent.com/RakambdaOrg/TampermonkeyScripts/master/AuchanCookies/AuchanCookies.user.js
// @downloadURL  https://raw.githubusercontent.com/RakambdaOrg/TampermonkeyScripts/master/AuchanCookies/AuchanCookies.user.js
// ==/UserScript==

(function() {
    'use strict';
    GM_registerMenuCommand('Copy Auchan cookie file', copyCookieFile);
})();

function copyCookieFile(){
    // KEYCLOAK_IDENTITY is HttpOnly: Violentmonkey has no API to read it, so it is pasted from the browser's cookie list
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
