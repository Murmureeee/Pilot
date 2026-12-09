# Code signing policy

Pilot currently distributes unsigned Windows installers. Production signing remains on the release roadmap. Releases signed through the SignPath Foundation program will carry this attribution if Pilot joins the program.

> Free code signing provided by SignPath.io, certificate by SignPath Foundation.

[SignPath.io](https://about.signpath.io/) · [SignPath Foundation](https://signpath.org/)

Pilot builds its Windows installer from the public repository with GitHub Actions. The maintainer reviews changes and will manually approve each SignPath signing request for the corresponding release commit. [Build workflow](../.github/workflows/windows.yml) · [Releases](https://github.com/Murmureeee/Pilot/releases)

Murmureeee is the maintainer, committer, reviewer, and signing approver. [Maintainer](https://github.com/Murmureeee)

Pilot's privacy policy describes local storage and connections to user-configured services, websites, and the GitHub Releases update feed. [Privacy policy](./PRIVACY.md)

## Windows release verification

For a production-signed release, enable `require_windows_signing` on the `prepare_release` run from `main`. Configure the expected certificate subject in `PILOT_WINDOWS_PUBLISHER`. The existing electron-builder certificate path takes `WIN_CSC_LINK` and uses `WIN_CSC_KEY_PASSWORD` for a password-protected certificate. This path applies when the issuer provides an exportable signing certificate.

The candidate checks the Authenticode signatures and timestamps on the installer, installed application, and uninstaller. It also checks that the update manifest hashes the signed installer and that the previous public Pilot installer can upgrade to the candidate without losing the existing conversation, settings, and enabled skill.

After publishing, run `verify_published_update` with the same signing option and the expected version. This checks the public installer, application, and uninstaller before and after applying the HTTPS update. The production signing certificate is only needed during packaging. The loopback test uses its own temporary certificate and exercises rejection of a signature without a timestamp. [Release workflow](../.github/workflows/windows.yml)

SignPath setup requires a project and signing policy in the approved organization, an artifact configuration, and a request approved by the maintainer. Once the project is available, the signing service must sign the application and uninstaller before they are embedded in the installer. The installer itself must be signed before generating the public update metadata. [SignPath GitHub integration](https://docs.signpath.io/trusted-build-systems/github)
