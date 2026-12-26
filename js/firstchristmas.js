(function () {
  'use strict';

  const media = window.FIRST_CHRISTMAS_MEDIA || { photos: [] };
  const photos = media.photos || [];
  const gallery = document.getElementById('xmas-gallery');
  const lightbox = document.getElementById('xmas-lightbox');
  const lightboxImage = lightbox.querySelector('.xmas-lightbox__image');
  const lightboxVideo = lightbox.querySelector('.xmas-lightbox__video');
  const lightboxCounter = lightbox.querySelector('.xmas-lightbox__counter');
  const lightboxDownload = lightbox.querySelector('.xmas-lightbox__download');
  let activeIndex = 0;

  function track(eventName, parameters) {
    if (typeof window.gtag === 'function') window.gtag('event', eventName, parameters);
  }

  function altText(index) {
    return `Avika's first Christmas, ${photos[index].type === 'video' ? 'video' : 'photo'} ${index + 1}`;
  }

  function stopVideo() {
    lightboxVideo.pause();
    lightboxVideo.removeAttribute('src');
    lightboxVideo.hidden = true;
  }

  function showPhoto() {
    const photo = photos[activeIndex];
    const isVideo = photo.type === 'video';
    stopVideo();
    lightboxImage.hidden = isVideo;
    if (isVideo) {
      lightboxImage.removeAttribute('src');
      lightboxVideo.poster = photo.thumb || '';
      lightboxVideo.src = photo.url;
      lightboxVideo.hidden = false;
    } else {
      lightboxImage.src = photo.url;
      lightboxImage.alt = altText(activeIndex);
    }
    lightboxCounter.textContent = `${activeIndex + 1} / ${photos.length}`;
    lightboxDownload.textContent = isVideo ? 'Download video' : 'Download photo';
    lightboxDownload.href = photo.download || photo.url;
    lightboxDownload.setAttribute('download', photo.fileName || '');
  }

  function openLightbox(index) {
    activeIndex = index;
    showPhoto();
    lightbox.hidden = false;
    document.body.style.overflow = 'hidden';
    lightbox.querySelector('.xmas-lightbox__close').focus();
  }

  function closeLightbox() {
    stopVideo();
    lightbox.hidden = true;
    document.body.style.overflow = '';
  }

  function moveLightbox(direction) {
    activeIndex = (activeIndex + direction + photos.length) % photos.length;
    showPhoto();
  }

  if (photos.length) {
    document.getElementById('xmas-hero').style.setProperty('--xmas-hero-image', `url("${media.hero || photos[0].url}")`);
    document.getElementById('xmas-count').textContent =
      `${photos.length} photos · tap any photo to view it full size and download it.`;
  }

  if (media.zip) {
    ['xmas-download-all', 'xmas-download-all-nav'].forEach(id => {
      const link = document.getElementById(id);
      link.href = media.zip;
      link.hidden = false;
      link.addEventListener('click', () => track('file_download', { content_type: 'first_christmas_zip' }));
    });
  }

  const fragment = document.createDocumentFragment();
  photos.forEach((photo, index) => {
    const button = document.createElement('button');
    const image = document.createElement('img');
    button.type = 'button';
    button.className = 'xmas-gallery__item';
    button.setAttribute('aria-label', `Open photo ${index + 1}`);
    image.src = photo.thumb || photo.url;
    image.alt = altText(index);
    image.loading = index < 8 ? 'eager' : 'lazy';
    image.decoding = 'async';
    button.appendChild(image);
    if (photo.type === 'video') {
      const badge = document.createElement('span');
      badge.className = 'xmas-gallery__badge';
      badge.textContent = '▶ Video';
      button.appendChild(badge);
    }
    button.addEventListener('click', () => openLightbox(index));
    fragment.appendChild(button);
  });
  gallery.appendChild(fragment);

  async function saveFile(url, fileName) {
    const status = lightboxDownload.textContent;
    lightboxDownload.textContent = 'Preparing…';
    try {
      const response = await fetch(url, { mode: 'cors' });
      if (!response.ok) throw new Error('Download failed');
      const objectUrl = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
    } catch (error) {
      window.open(url, '_blank', 'noopener');
    } finally {
      lightboxDownload.textContent = status;
    }
  }

  lightboxDownload.addEventListener('click', event => {
    const photo = photos[activeIndex];
    event.preventDefault();
    track('file_download', { content_type: 'first_christmas_photo', item_id: photo.fileName });
    saveFile(photo.download || photo.url, photo.fileName || '');
  });
  lightbox.querySelector('.xmas-lightbox__close').addEventListener('click', closeLightbox);
  lightbox.querySelector('.xmas-lightbox__arrow--previous').addEventListener('click', () => moveLightbox(-1));
  lightbox.querySelector('.xmas-lightbox__arrow--next').addEventListener('click', () => moveLightbox(1));
  lightbox.addEventListener('click', event => {
    if (event.target === lightbox) closeLightbox();
  });

  let touchStartX = null;
  lightbox.addEventListener('touchstart', event => { touchStartX = event.touches[0].clientX; }, { passive: true });
  lightbox.addEventListener('touchend', event => {
    if (touchStartX === null) return;
    const deltaX = event.changedTouches[0].clientX - touchStartX;
    touchStartX = null;
    if (Math.abs(deltaX) > 50) moveLightbox(deltaX < 0 ? 1 : -1);
  });

  document.addEventListener('keydown', event => {
    if (lightbox.hidden) return;
    if (event.key === 'Escape') closeLightbox();
    if (event.key === 'ArrowLeft') moveLightbox(-1);
    if (event.key === 'ArrowRight') moveLightbox(1);
  });

  document.getElementById('xmas-share').addEventListener('click', async () => {
    const status = document.getElementById('xmas-status');
    const shareData = {
      title: 'Avika’s First Christmas',
      text: 'View and download the photos from Avika’s first Christmas.',
      url: window.location.href
    };
    try {
      if (navigator.share) {
        await navigator.share(shareData);
        status.textContent = 'Shared successfully';
      } else {
        await navigator.clipboard.writeText(window.location.href);
        status.textContent = 'Link copied to clipboard';
      }
    } catch (error) {
      if (error.name !== 'AbortError') status.textContent = 'Copy the page address from your browser to share it';
    }
  });
})();
