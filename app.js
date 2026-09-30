document.addEventListener('DOMContentLoaded', () => {
  // Theme Switcher Logic for Pill Toggle
  const themeToggle = document.getElementById('theme-toggle');
  const iconDark = document.getElementById('icon-dark');
  const iconLight = document.getElementById('icon-light');

  // Check saved theme preference
  const savedTheme = localStorage.getItem('xnight-theme') || 'dark';
  if (savedTheme === 'light') {
    applyTheme('light');
  } else {
    applyTheme('dark');
  }

  if (themeToggle) {
    themeToggle.addEventListener('click', () => {
      const currentTheme = document.body.getAttribute('data-theme');
      const newTheme = currentTheme === 'light' ? 'dark' : 'light';
      applyTheme(newTheme);
      localStorage.setItem('xnight-theme', newTheme);
    });

    // Keyboard support
    themeToggle.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        themeToggle.click();
      }
    });
  }

  function applyTheme(theme) {
    if (theme === 'light') {
      document.body.setAttribute('data-theme', 'light');
      if (iconDark) iconDark.classList.remove('active');
      if (iconLight) iconLight.classList.add('active');
    } else {
      document.body.removeAttribute('data-theme');
      if (iconLight) iconLight.classList.remove('active');
      if (iconDark) iconDark.classList.add('active');
    }
  }

  // FAQ Accordion Toggle
  const faqItems = document.querySelectorAll('.faq-item');
  faqItems.forEach(item => {
    const question = item.querySelector('.faq-question');
    question.addEventListener('click', () => {
      const isActive = item.classList.contains('active');
      faqItems.forEach(i => i.classList.remove('active'));
      if (!isActive) {
        item.classList.add('active');
      }
    });
  });

  // Modal Window Logic for Пользовательское соглашение
  const termsModal = document.getElementById('terms-modal');
  const openTermsLink = document.getElementById('open-terms-link');
  const openPrivacyLink = document.getElementById('open-privacy-link');
  const footerTermsBottom = document.getElementById('footer-terms-bottom');
  const modalCloseBtn = document.getElementById('modal-close-btn');
  const modalAcceptBtn = document.getElementById('modal-accept-btn');

  function openModal(e) {
    if (e) e.preventDefault();
    if (termsModal) {
      termsModal.classList.add('open');
      termsModal.setAttribute('aria-hidden', 'false');
      document.body.style.overflow = 'hidden';
    }
  }

  function closeModal() {
    if (termsModal) {
      termsModal.classList.remove('open');
      termsModal.setAttribute('aria-hidden', 'true');
      document.body.style.overflow = '';
    }
  }

  if (openTermsLink) openTermsLink.addEventListener('click', openModal);
  if (openPrivacyLink) openPrivacyLink.addEventListener('click', openModal);
  if (footerTermsBottom) footerTermsBottom.addEventListener('click', openModal);
  if (modalCloseBtn) modalCloseBtn.addEventListener('click', closeModal);
  if (modalAcceptBtn) modalAcceptBtn.addEventListener('click', closeModal);

  if (termsModal) {
    termsModal.addEventListener('click', (e) => {
      if (e.target === termsModal) {
        closeModal();
      }
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && termsModal && termsModal.classList.contains('open')) {
      closeModal();
    }
  });
});
