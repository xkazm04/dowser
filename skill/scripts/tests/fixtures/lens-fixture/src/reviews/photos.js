'use strict';
// Review photos: a customer who bought a product may add a photo to their review; we keep a small thumbnail.
const { execSync } = require('node:child_process');
const path = require('node:path');

const UPLOADS = path.join(__dirname, '..', '..', 'data', 'uploads');

/** Writes a 320 px thumbnail next to an uploaded photo, with ImageMagick. */
function makeThumbnail(upload) {
  const src = path.join(UPLOADS, upload.originalName);
  execSync(`convert "${src}" -resize 320x320 "${src}.thumb.jpg"`);
  return `${src}.thumb.jpg`;
}

module.exports = { makeThumbnail };
