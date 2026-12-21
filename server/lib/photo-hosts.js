'use strict';
// Where photos may be downloaded from. A photo address can come from the
// browser (choosing a photo): without this list the station would fetch any
// address, a page of the local network included, and serve it back as a photo.
const PHOTO_HOSTS = ['inaturalist-open-data.s3.amazonaws.com', 'images.unsplash.com'];
const PHOTO_DOMAINS = ['inaturalist.org', 'wikimedia.org', 'staticflickr.com'];
function isPhotoUrl(u) {
  let url;
  try { url = new URL(u); } catch { return false; }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return false;
  const h = url.hostname.toLowerCase();
  return PHOTO_HOSTS.includes(h) || PHOTO_DOMAINS.some(d => h === d || h.endsWith('.' + d));
}

module.exports = { isPhotoUrl, PHOTO_HOSTS, PHOTO_DOMAINS };
