# assetstore

Local, single-process blob storage for attachments and generated assets.
`Put(namespace, data)` returns a content ID and reports deduplication.
`Get`, `Delete` and `Sweep` read, remove and expire blobs. Re-uploading an
existing blob renews its idle TTL; reading does not. Quotas and a maximum
blob size can be configured. Put scans the directory to account for quotas
after restart, so this is for small installations.

The caller supplies an authorized namespace and handles file validation,
HTTP responses and signed links. Use a dedicated trusted directory.
Module: `github.com/ww028/docparse/assetstore`; Go 1.27.
