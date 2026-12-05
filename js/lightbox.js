// Photo viewer: one photo at a time, with arrows, keys and swipes

// Longest edge of the files in images/optimized/xlarge
const SHARP_EDGE = 2048;

class PhotoLightbox {
    constructor() {
        this.lightbox = document.getElementById('lightbox');
        this.lightboxImg = document.getElementById('lightbox-img');
        this.lightboxClose = document.getElementById('lightbox-close');
        this.lightboxPrev = document.getElementById('lightbox-prev');
        this.lightboxNext = document.getElementById('lightbox-next');
        this.lightboxCounter = document.getElementById('lightbox-counter');
        this.lightboxCaption = document.getElementById('lightbox-caption');
        
        this.photoItems = [];
        this.currentIndex = 0;
        
        this.init();
    }

    init() {
        if (!this.lightbox || !this.lightboxImg || !this.lightboxClose || !this.lightboxPrev || !this.lightboxNext || !this.lightboxCounter) {
            return;
        }

        // Get all photo items and their data
        this.updatePhotoItems();
        
        // Setup event listeners
        this.setupEventListeners();
    }

    updatePhotoItems() {
        // Get fresh photo items (important for dynamic loading)
        this.photoItems = Array.from(document.querySelectorAll('.photo-item:not(.is-filtered-out)')).flatMap(item => {
            const img = item.querySelector('img');
            if (!img) return [];

            return [{
                element: item,
                img: img,
                // The full-size original; the grid itself shows smaller files from srcset
                src: img.getAttribute('src'),
                alt: img.alt || 'Photo'
            }];
        });
    }

    setupEventListeners() {
        document.addEventListener('click', (e) => {
            if (!(e.target instanceof Element)) return;
            const photoItem = e.target.closest('.photo-item');
            if (!photoItem) return;

            this.updatePhotoItems();
            const index = this.photoItems.findIndex(item => item.element === photoItem);
            if (index !== -1) {
                this.openLightbox(index);
            }
        });

        // Make photos reachable and openable from the keyboard
        document.querySelectorAll('.photo-item').forEach((item) => {
            const img = item.querySelector('img');
            if (!img) return;
            item.setAttribute('tabindex', '0');
            item.setAttribute('role', 'button');
            // The button label replaces its content, so carry the overlay text too
            const details = ['.photo-location', '.photo-year']
                .map((sel) => item.querySelector(sel)?.textContent.trim())
                .filter(Boolean);
            item.setAttribute('aria-label', [`View photo: ${img.alt || 'Photo'}`, ...details].join(', '));
            item.addEventListener('keydown', (e) => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                e.preventDefault();
                item.click();
            });
        });

        // Navigation buttons
        this.lightboxClose.addEventListener('click', () => this.closeLightbox());
        this.lightboxPrev.addEventListener('click', () => this.previousPhoto());
        this.lightboxNext.addEventListener('click', () => this.nextPhoto());

        // Click outside to close
        this.lightbox.addEventListener('click', (e) => {
            if (e.target === this.lightbox) {
                this.closeLightbox();
            }
        });

        // Keyboard navigation
        document.addEventListener('keydown', (e) => {
            if (!this.lightbox.classList.contains('active')) return;
            
            switch(e.key) {
                case 'Tab': {
                    // Keep focus inside the dialog
                    const focusables = [this.lightboxClose, this.lightboxPrev, this.lightboxNext];
                    const current = focusables.indexOf(document.activeElement);
                    const step = e.shiftKey ? -1 : 1;
                    e.preventDefault();
                    focusables[(current + step + focusables.length) % focusables.length].focus();
                    break;
                }
                case 'Escape':
                    this.closeLightbox();
                    break;
                case 'ArrowLeft':
                    e.preventDefault();
                    this.previousPhoto();
                    break;
                case 'ArrowRight':
                    e.preventDefault();
                    this.nextPhoto();
                    break;
            }
        });

        // Touch/swipe support for mobile
        this.setupTouchNavigation();
    }

    setupTouchNavigation() {
        let startX = 0;
        let endX = 0;
        let isTracking = false;

        this.lightboxImg.addEventListener('touchstart', (e) => {
            startX = e.touches[0].clientX;
            endX = startX;
            isTracking = true;
        });

        this.lightboxImg.addEventListener('touchmove', (e) => {
            if (!isTracking) return;
            endX = e.touches[0].clientX;
        });

        this.lightboxImg.addEventListener('touchend', () => {
            if (!isTracking) return;
            isTracking = false;

            const diffX = startX - endX;
            const threshold = 50; // Minimum swipe distance

            if (Math.abs(diffX) >= threshold) {
                if (diffX > 0) {
                    this.nextPhoto(); // Swipe left = next
                } else {
                    this.previousPhoto(); // Swipe right = previous
                }
            }
        });
    }

    openLightbox(index) {
        // Update photo items in case new ones were loaded
        this.updatePhotoItems();
        if (index < 0 || index >= this.photoItems.length) return;
        
        this.currentIndex = index;
        this.updateLightboxContent();
        this.returnFocusTo = document.activeElement;
        this.lightbox.classList.add('active');
        document.body.style.overflow = 'hidden';
        this.lightboxClose.focus();
    }

    closeLightbox() {
        this.lightbox.classList.remove('active');
        document.body.style.overflow = '';
        const opener = this.photoItems[this.currentIndex]?.element || this.returnFocusTo;
        if (opener && typeof opener.focus === 'function') opener.focus();
    }

    previousPhoto() {
        if (this.photoItems.length === 0) return;

        this.currentIndex = this.currentIndex === 0 
            ? this.photoItems.length - 1 
            : this.currentIndex - 1;
        this.updateLightboxContent();
    }

    nextPhoto() {
        if (this.photoItems.length === 0) return;

        this.currentIndex = this.currentIndex === this.photoItems.length - 1 
            ? 0 
            : this.currentIndex + 1;
        this.updateLightboxContent();
    }

    sizedSrc(photo, size) {
        return `images/optimized/${size}/${photo.src.split('/').pop()}`;
    }

    load(src) {
        return new Promise((resolve, reject) => {
            const probe = new Image();
            probe.onload = resolve;
            probe.onerror = reject;
            probe.src = src;
        });
    }

    // The grid has already downloaded a small file of this photo, so that
    // shows at once and a sharp one replaces it when it arrives. The original
    // is 15 MB and up: it loads only on a screen large enough to show the
    // difference, or when the sharp file is missing.
    showPhoto(photo) {
        const img = this.lightboxImg;
        const request = this.request = (this.request || 0) + 1;
        const stillShowing = () => request === this.request;
        const show = (src) => {
            if (stillShowing()) img.src = src;
        };

        // The box takes the photo's shape, so nothing moves when files swap
        const thumb = photo.img;
        const width = Number(thumb.getAttribute('width')) || thumb.naturalWidth;
        const height = Number(thumb.getAttribute('height')) || thumb.naturalHeight;
        if (width && height) img.style.setProperty('--ratio', width / height);
        else img.style.removeProperty('--ratio');

        img.alt = photo.alt;
        img.src = thumb.currentSrc || this.sizedSrc(photo, 'small');

        const sharp = this.sizedSrc(photo, 'xlarge');
        this.load(sharp)
            .then(() => {
                show(sharp);
                if (!stillShowing()) return;

                // Have the next photo ready before it is asked for
                const next = this.photoItems[(this.currentIndex + 1) % this.photoItems.length];
                if (next !== photo) this.load(this.sizedSrc(next, 'xlarge')).catch(() => {});

                // Only a very large screen can show more than the sharp file
                // holds. If the original won't load, the sharp one stays.
                const drawn = Math.max(img.clientWidth, img.clientHeight) * (window.devicePixelRatio || 1);
                if (drawn > SHARP_EDGE * 1.5) this.load(photo.src).then(() => show(photo.src), () => {});
            }, () => show(photo.src));
    }

    updateLightboxContent() {
        if (!this.photoItems[this.currentIndex]) return;

        const currentPhoto = this.photoItems[this.currentIndex];
        this.showPhoto(currentPhoto);

        // Where and when, for the photos that have a known place
        if (this.lightboxCaption) {
            const place = currentPhoto.element.querySelector('.photo-location:not(.photo-location-unknown)')?.textContent.trim();
            const year = currentPhoto.element.querySelector('.photo-year')?.textContent.trim();
            this.lightboxCaption.textContent = [place, year].filter(Boolean).join(', ');
        }

        // Update counter
        this.lightboxCounter.textContent = `${this.currentIndex + 1} / ${this.photoItems.length}`;

        // Show/hide navigation arrows for single photo
        if (this.photoItems.length <= 1) {
            this.lightboxPrev.style.display = 'none';
            this.lightboxNext.style.display = 'none';
        } else {
            this.lightboxPrev.style.display = 'flex';
            this.lightboxNext.style.display = 'flex';
        }
    }
}

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
    new PhotoLightbox();
});
