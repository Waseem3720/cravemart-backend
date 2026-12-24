const sharp = require('sharp');
const config = require('../config/config');
const HttpError = require('../utils/http-error');

const FORMAT_META = Object.freeze({
  jpeg: { ext: 'jpg', mime: 'image/jpeg', acceptedMimes: ['image/jpeg', 'image/jpg'] },
  png: { ext: 'png', mime: 'image/png', acceptedMimes: ['image/png'] },
  webp: { ext: 'webp', mime: 'image/webp', acceptedMimes: ['image/webp'] },
  pdf: { ext: 'pdf', mime: 'application/pdf', acceptedMimes: ['application/pdf'] },
});

function detectMagicFormat(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'png';
  }

  // WebP: RIFF <size> WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }

  // PDF: %PDF-
  if (buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    return 'pdf';
  }

  return null;
}

async function validateAndNormalizeImage(buffer, category, declaredMime) {
  if (buffer.length > category.maxBytes) {
    throw HttpError.payloadTooLarge(
      `Image exceeds the maximum size of ${Math.round(category.maxBytes / (1024 * 1024))} MB.`
    );
  }

  const magicFormat = detectMagicFormat(buffer);
  if (!magicFormat || !category.allowedFormats.includes(magicFormat)) {
    throw HttpError.unsupportedMediaType(
      `Invalid image file content. Allowed formats: ${category.allowedFormats.join(', ')}.`
    );
  }

  const metaInfo = FORMAT_META[magicFormat];
  const normalizedDeclared = String(declaredMime || '').trim().toLowerCase();
  if (normalizedDeclared && !metaInfo.acceptedMimes.includes(normalizedDeclared)) {
    throw HttpError.unsupportedMediaType(
      `Declared MIME type (${normalizedDeclared}) does not match detected content (${metaInfo.mime}).`
    );
  }

  let metadata;
  let processedBuffer;
  try {
    const pipeline = sharp(buffer, {
      failOn: 'error',
      limitInputPixels: config.upload.maxImagePixels,
      sequentialRead: true,
    });

    metadata = await pipeline.metadata();

    if (!metadata || metadata.format !== magicFormat) {
      throw HttpError.unsupportedMediaType('Decoded image format does not match file signature.');
    }

    const { width, height } = metadata;
    if (!width || !height || width < 1 || height < 1) {
      throw HttpError.unsupportedMediaType('Image has invalid dimensions.');
    }
    if (width > config.upload.maxImageWidth || height > config.upload.maxImageHeight) {
      throw HttpError.badRequest(
        `Image dimensions (${width}x${height}) exceed maximum allowed ${config.upload.maxImageWidth}x${config.upload.maxImageHeight}.`,
        'IMAGE_DIMENSIONS_EXCEEDED'
      );
    }
    if (width * height > config.upload.maxImagePixels) {
      throw HttpError.badRequest(
        `Image pixel count exceeds maximum allowed (${config.upload.maxImagePixels}).`,
        'IMAGE_PIXELS_EXCEEDED'
      );
    }

    // Fully decode and re-encode (strips EXIF/metadata and any appended polyglot bytes).
    let outputPipeline = sharp(buffer, {
      failOn: 'error',
      limitInputPixels: config.upload.maxImagePixels,
    }).rotate();

    if (magicFormat === 'jpeg') {
      outputPipeline = outputPipeline.jpeg({ quality: 90, mozjpeg: true });
    } else if (magicFormat === 'png') {
      outputPipeline = outputPipeline.png({ compressionLevel: 9 });
    } else if (magicFormat === 'webp') {
      outputPipeline = outputPipeline.webp({ quality: 90 });
    }

    const result = await outputPipeline.toBuffer({ resolveWithObject: true });
    processedBuffer = result.data;
    metadata = result.info;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw HttpError.unsupportedMediaType(
      'Image file could not be decoded or exceeds safe pixel limits.',
      'INVALID_IMAGE_CONTENT'
    );
  }

  return {
    buffer: processedBuffer,
    format: magicFormat,
    ext: metaInfo.ext,
    mimeType: metaInfo.mime,
    width: metadata.width,
    height: metadata.height,
    sizeBytes: processedBuffer.length,
  };
}

function validatePdf(buffer, category, declaredMime) {
  if (buffer.length > category.maxBytes) {
    throw HttpError.payloadTooLarge(
      `PDF exceeds the maximum size of ${Math.round(category.maxBytes / (1024 * 1024))} MB.`
    );
  }

  const magicFormat = detectMagicFormat(buffer);
  if (magicFormat !== 'pdf' || !category.allowedFormats.includes('pdf')) {
    throw HttpError.unsupportedMediaType('Invalid PDF file content. Only PDF files are allowed.');
  }

  const normalizedDeclared = String(declaredMime || '').trim().toLowerCase();
  if (normalizedDeclared && !FORMAT_META.pdf.acceptedMimes.includes(normalizedDeclared)) {
    throw HttpError.unsupportedMediaType(
      `Declared MIME type (${normalizedDeclared}) does not match PDF content (application/pdf).`
    );
  }

  const header = buffer.subarray(0, 16).toString('latin1');
  if (!/^%PDF-(1\.[0-7]|2\.0)/.test(header)) {
    throw HttpError.unsupportedMediaType('Invalid PDF header version.', 'INVALID_PDF_CONTENT');
  }

  const tail = buffer.subarray(Math.max(0, buffer.length - 2048)).toString('latin1');
  if (!tail.includes('%%EOF')) {
    throw HttpError.unsupportedMediaType('PDF file appears truncated or malformed (missing EOF marker).', 'INVALID_PDF_CONTENT');
  }

  return {
    buffer,
    format: 'pdf',
    ext: 'pdf',
    mimeType: 'application/pdf',
    width: null,
    height: null,
    sizeBytes: buffer.length,
  };
}

async function validateUpload(file, category) {
  if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
    throw HttpError.badRequest('A non-empty file is required.', 'FILE_REQUIRED');
  }

  if (category.kind === 'image') {
    return validateAndNormalizeImage(file.buffer, category, file.mimetype);
  }
  if (category.kind === 'pdf') {
    return validatePdf(file.buffer, category, file.mimetype);
  }

  throw HttpError.unsupportedMediaType('Unsupported media category kind.');
}

module.exports = {
  detectMagicFormat,
  validateAndNormalizeImage,
  validatePdf,
  validateUpload,
  FORMAT_META,
};
