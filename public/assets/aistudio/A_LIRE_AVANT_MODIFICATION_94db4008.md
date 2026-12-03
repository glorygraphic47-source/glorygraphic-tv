# GLORY Pub — accès au code et reprise par une autre IA

Ce dossier contient le code source de la version 1 publiée le 3 décembre 2026.
Site : https://glory-pub-international.cool-cariba-9080.chatgpt.site

## Pour demander une étude ou des modifications

1. Joignez le ZIP complet à une IA qui sait lire les fichiers et travailler sur un projet de code.
2. Copiez le contenu de PROMPT_POUR_AUTRE_IA.txt et ajoutez votre demande précise.
3. Demandez une analyse puis le projet complet corrigé, ou un patch accompagné de la liste des fichiers modifiés.
4. Conservez ce ZIP original comme point de départ.
5. Les fichiers modifiés doivent ensuite être testés et redéployés pour apparaître sur le site en ligne. Modifier le ZIP ne modifie pas le site.

Si l’autre IA ne lit pas les ZIP, décompressez le dossier et joignez les fichiers concernés. Un assistant intégré à un éditeur de code peut travailler directement dans le dossier GLORY_PUB.

## Fichiers à examiner en priorité

- app/page.tsx : interface, filtres, comparaison, brouillons, formulaires et exports.
- app/globals.css : présentation et adaptation aux écrans mobiles.
- lib/pub-data.ts : pays, répertoire initial, grille comparative, validation des coordonnées et liens de contact.
- app/api/check/route.ts : vérification HTTP des destinations prévues par le serveur.
- app/api/discover/route.ts : adaptateur de recherche Brave Search, inactif sans clé serveur.
- app/chatgpt-auth.ts et worker/index.ts : identité et environnement d’exécution.
- package.json, package-lock.json et vite.config.ts : dépendances et construction.
- tests/core.test.mjs : tests des contacts, des filtres et de certains comportements de sécurité.
- .openai/hosting.json : identité du site existant ; conserver son project_id pour une reprise de ce même site dans Sites.

## Technologie et installation

Le projet utilise React, TypeScript, Vinext/Vite et Cloudflare Workers, avec l’intégration d’hébergement Sites. Ce n’est pas un simple site HTML, ni un projet Next.js standard à déployer sans adaptation sur n’importe quel hébergeur.

Node.js 22.13 ou plus récent est déclaré dans package.json. Après décompression, ouvrir un terminal dans GLORY_PUB :

    npm run install:ci
    npm run dev

Contrôles :

    node node_modules/typescript/bin/tsc --noEmit
    node --experimental-strip-types --test tests/core.test.mjs
    npm run build

Le processus Sites d’origine utilise aussi ses propres outils de synchronisation et de publication. Un déploiement chez un autre hébergeur nécessite d’étudier et d’adapter l’authentification, le Worker et la configuration.

## État réel de la version 1

Disponible : sélection de 18 pays, comparaison documentée, grille d’adéquation explicite, vérification d’accessibilité HTTP, coordonnées internationales, brouillons locaux, liens WhatsApp/e-mail et exports TXT/HTML.

À connecter : recherche web étendue (secret serveur BRAVE_SEARCH_API_KEY), comptes et adaptateurs de publication par site, envoi de campagnes e-mail. Les liens mailto ouvrent seulement un brouillon ; ils n’envoient pas de campagne. Le site ne dispose ni d’un VPN français ni d’un navigateur autonome opérationnel.

Le trafic, les ventes et les preuves de publication ne sont pas inventés. Les conditions initiales des plateformes doivent être revalidées avant toute intégration.

## Données et accès

Les brouillons et les coordonnées saisis dans l’interface sont enregistrés dans le navigateur : ils ne font pas partie de ce ZIP. Les bases serveur, les connexions à des services et les identifiants de publication ne sont pas inclus. Aucun accès à votre compte ChatGPT ni au site privé n’est accordé à une autre IA par la simple transmission de ces sources.

Ce ZIP exclut l’historique Git, les dépendances installées, les fichiers de construction et l’état local d’exécution. Les dépendances se réinstallent à partir des fichiers de configuration.

## Remettre les modifications sur le site actuel

Rapportez le projet corrigé ou le patch dans cette conversation, en précisant de mettre à jour le site GLORY Pub existant. La reprise devra vérifier la version en ligne pour éviter d’écraser des modifications plus récentes, tester les changements puis les republier avec vos accès autorisés.
