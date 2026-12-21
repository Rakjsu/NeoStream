/**
 * Rotas PÚBLICAS do servidor do controle remoto (sem PIN, de propósito):
 * /health, a página do controle e os assets do PWA. Separadas do
 * webRemoteServer.ts para que o arquivo grande só guarde o que é autenticado.
 *
 * Mudar a lista de rotas públicas é decisão consciente: o teste
 * webRemoteRoutes.test.ts compara esta lista com a do fonte.
 */

import type http from 'node:http'
import { renderRemotePage, type RemoteAccent } from './webRemotePage'
import { REMOTE_ICON_SVG, buildManifest, solidPng } from './webRemoteAssets'

export interface PublicRouteContext {
    lang: string
    accent: RemoteAccent | null
}

/** Responde a rota pública e devolve `true`; `false` = a rota não é pública. */
export function handlePublicRoute(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    ctx: PublicRouteContext,
): boolean {
    if (req.url === '/health') {
        // 🩺 Rota pública de propósito: é assim que o app do celular acha o
        // desktop varrendo a /24 (ele confere só `ok` + `app`).
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
        // Versão, features e uptime SAÍRAM daqui: sem PIN nenhum, eles
        // diziam a um scanner qual build cada PC roda (logo, quais furos
        // ele tem) e há quanto tempo o dono está longe. Quem precisa da
        // versão é o app, e ele já a recebe no hello do WS — autenticado.
        res.end(JSON.stringify({ ok: true, app: 'neostream-remote' }))
        return true
    }
    if (req.url === '/' || req.url === '/index.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
        // PIN is NOT injected — the phone must enter the code shown on
        // the desktop settings screen (the page prompts + stores it).
        res.end(renderRemotePage(ctx.lang, ctx.accent ?? undefined))
        return true
    }
    // PWA assets: "Add to home screen" installs the remote as a real app.
    if (req.url === '/manifest.webmanifest') {
        res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'max-age=3600' })
        res.end(buildManifest(ctx.lang))
        return true
    }
    if (req.url === '/icon.svg') {
        res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'max-age=86400' })
        res.end(REMOTE_ICON_SVG)
        return true
    }
    if (req.url === '/icon.png') {
        // iOS apple-touch-icon (can't take the SVG) — solid indigo square.
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=86400' })
        res.end(solidPng(180, 0x4f, 0x46, 0xe5))
        return true
    }
    return false
}
