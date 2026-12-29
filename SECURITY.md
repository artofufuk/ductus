# security

## reporting a problem

Please do not open a public issue for something that can be used against people who have Ductus installed. Write it in the [private report form](https://github.com/artofufuk/ductus/security/advisories/new) instead ("Report a vulnerability" under Security). Only you and the maintainers can read it.

What helps:

- the version, from the end of the menu in the corner of the panel, such as `Ductus 0.3.1 (01eacc8)`
- the version of Illustrator and of the system
- the steps, and the file if one is needed. Attach it to the report and nowhere else
- what somebody could do with it

You get an answer in the report. When the problem is fixed, it is described there and in the [changelog](CHANGELOG.md), with your name if you like.

## versions

Fixes come with the next release. Older versions do not get their own, so please try the [latest release](https://github.com/artofufuk/ductus/releases/latest) first.

## what counts

- A font, a source or a document that makes the panel run code, write outside of the folder that was chosen, or read other files.
- The installers for macOS and Windows, and the check for updates.

An installer that macOS or Windows warns about is not a problem of this kind. The installers have no developer certificate, and the [readme](README.md#install) says how to open them. If the file did not come from the releases of this repository, do not open it.

A damaged font that closes the panel or is read wrong is an ordinary bug. Open an issue for it.
