/**
 * A tag empurrada bate com a versao do package.json?
 *
 * O bump da versao e um commit manual separado ("chore(release): prepare
 * v4.49.0"). Se a tag `v4.50.0` for empurrada de um commit ainda em 4.49.0, o
 * electron-builder gera os `latest*.yml` com `version: 4.49.0` e o updater de
 * quem ja esta em 4.49.0 conclui "ja estou atualizado": para 100% dos usuarios
 * a release simplesmente nao existe.
 *
 * Roda no job `verificar` do release.yml, ANTES de buildar os tres sistemas
 * (antes ficava no fim, em build/verify-update-feed.cjs, depois de ~30 min de
 * empacotamento a toa). Sem GITHUB_REF_NAME (rodando na mao) nao ha o que comparar.
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')

/** Devolve a mensagem do problema, ou null. */
function conferirTag(refName, pkgVersion) {
    const tag = String(refName || '').replace(/^v/, '')
    if (tag && tag !== pkgVersion) {
        return `a tag (${refName}) não bate com a versão do package.json (${pkgVersion}). `
            + 'O bump do package.json é um commit separado: a tag saiu de um commit velho, '
            + 'e o updater de quem já está nessa versão nunca vai oferecer a nova.'
    }
    return null
}

function main() {
    const pkgVersion = JSON.parse(
        fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf-8')
    ).version
    const problema = conferirTag(process.env.GITHUB_REF_NAME, pkgVersion)
    if (problema) {
        console.error(`[check-tag-version] ${problema}`)
        process.exit(1)
    }
    console.log(`[check-tag-version] OK (package.json ${pkgVersion}, tag ${process.env.GITHUB_REF_NAME || 'ausente'}).`)
}

if (require.main === module) main()

module.exports = { conferirTag }
