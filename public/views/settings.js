import { el, clear } from '../utils/dom.js';

export function renderSettings(container, api) {
  clear(container);

  function render() {
    clear(container);
    container.appendChild(el('h2', { className: 'view-title' }, 'Settings'));

    const authSection = el('section', { className: 'settings-section' });
    authSection.appendChild(el('h3', {}, 'Account'));

    const stored = document.cookie.includes('sid=');
    if (stored) {
      authSection.appendChild(renderAuthStatus(api, () => render()));
    } else {
      authSection.appendChild(renderAuthForm(api, () => render()));
    }
    container.appendChild(authSection);

    const prefsSection = el('section', { className: 'settings-section' });
    prefsSection.appendChild(el('h3', {}, 'Store Preferences (coming soon)'));
    prefsSection.appendChild(el('p', { className: 'quiet' }, 'Select and rank your preferred stores for personalised deals.'));
    container.appendChild(prefsSection);

    const aboutSection = el('section', { className: 'settings-section' });
    aboutSection.appendChild(el('h3', {}, 'About'));
    aboutSection.appendChild(el('p', { className: 'quiet' }, 'price\u00b7minder \u2014 New Zealand grocery price intelligence. Collects prices from major NZ grocery retailers.'));
    container.appendChild(aboutSection);
  }

  render();
}

function renderAuthForm(api, onSuccess) {
  const wrap = el('div', { className: 'auth-form-wrap' });
  const tabs = el('div', { className: 'auth-tabs' });
  let mode = 'login';

  const loginTab = el('button', { className: 'auth-tab active', onClick: () => { mode = 'login'; update(); } }, 'Sign In');
  const registerTab = el('button', { className: 'auth-tab', onClick: () => { mode = 'register'; update(); } }, 'Create Account');
  tabs.appendChild(loginTab);
  tabs.appendChild(registerTab);
  wrap.appendChild(tabs);

  const form = el('form', { className: 'auth-form', onSubmit: handleSubmit });
  const errorEl = el('div', { className: 'auth-error hide' });
  form.appendChild(errorEl);

  // Form rules mirror the server exactly (src/server/handlers/private.js):
  // username ^[a-zA-Z][a-zA-Z0-9_-]{2,29}$, password 8-256 chars. The hints
  // surface those rules before submit so server rejections stay rare.
  const usernameField = el('div', { className: 'auth-field' });
  usernameField.appendChild(el('label', { htmlFor: 'auth-username' }, 'Username'));
  usernameField.appendChild(el('input', {
    id: 'auth-username',
    name: 'username',
    required: true,
    minlength: '3',
    maxlength: '30',
    pattern: '[a-zA-Z][a-zA-Z0-9_-]{2,29}',
    title: '3-30 characters, starting with a letter; only letters, numbers, underscores or hyphens',
  }));
  usernameField.appendChild(el('small', { className: 'quiet' }, '3-30 characters, starting with a letter; only letters, numbers, _ or -.'));
  form.appendChild(usernameField);

  const passwordField = el('div', { className: 'auth-field' });
  passwordField.appendChild(el('label', { htmlFor: 'auth-password' }, 'Password'));
  passwordField.appendChild(el('input', {
    id: 'auth-password',
    name: 'password',
    type: 'password',
    required: true,
    minlength: '8',
    maxlength: '256',
    title: 'Between 8 and 256 characters',
  }));
  passwordField.appendChild(el('small', { className: 'quiet' }, 'At least 8 characters.'));
  form.appendChild(passwordField);

  const submitBtn = el('button', { type: 'submit', className: 'btn btn-primary' }, 'Sign In');
  form.appendChild(submitBtn);
  wrap.appendChild(form);

  function update() {
    loginTab.className = `auth-tab ${mode === 'login' ? 'active' : ''}`;
    registerTab.className = `auth-tab ${mode === 'register' ? 'active' : ''}`;
    submitBtn.textContent = mode === 'login' ? 'Sign In' : 'Create Account';
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const username = form.username.value.trim();
    const password = form.password.value;
    if (!username || !password) return;

    errorEl.classList.add('hide');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Please wait\u2026';

    try {
      if (mode === 'login') {
        await api.login({ username, password });
      } else {
        await api.register({ username, password });
        await api.login({ username, password });
      }
      onSuccess();
    } catch (err) {
      errorEl.textContent = err.data?.error || 'Invalid credentials';
      errorEl.classList.remove('hide');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = mode === 'login' ? 'Sign In' : 'Create Account';
    }
  }

  return wrap;
}

function renderAuthStatus(api, onLogout) {
  const wrap = el('div', { className: 'auth-status' });
  wrap.appendChild(el('p', {}, 'Signed in'));
  const logoutBtn = el('button', {
    className: 'btn btn-outline',
    onClick: async () => {
      try { await api.logout(); } catch {}
      onLogout();
    }
  }, 'Sign Out');
  wrap.appendChild(logoutBtn);
  return wrap;
}
