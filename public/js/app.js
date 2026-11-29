(function () {
  function showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    if (!container) return;

    const el = document.createElement('div');
    el.className = `toast ${type === 'success' ? 'toast--success' : type === 'error' ? 'toast--error' : ''}`;
    el.textContent = message;
    container.appendChild(el);

    setTimeout(() => {
      el.remove();
    }, 4500);
  }

  // Mobile sidebar drawer
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('sidebarBackdrop');
  const menuBtn = document.getElementById('mobileMenuBtn');
  if (menuBtn && sidebar && backdrop) {
    const toggleSidebar = () => {
      sidebar.classList.toggle('is-open');
      backdrop.classList.toggle('is-open');
    };
    menuBtn.addEventListener('click', toggleSidebar);
    backdrop.addEventListener('click', toggleSidebar);
  }

  // Copy buttons
  document.addEventListener('click', async (e) => {
    const copyBtn = e.target.closest('[data-copy-target], [data-copy-text]');
    if (copyBtn) {
      let text = copyBtn.getAttribute('data-copy-text') || '';
      const targetId = copyBtn.getAttribute('data-copy-target');
      if (targetId) {
        const input = document.getElementById(targetId);
        if (input) text = input.value;
      }
      if (!text) {
        showToast('Kuch copy karne ke liye empty hai.', 'error');
        return;
      }
      try {
        await navigator.clipboard.writeText(text);
        showToast('Copied to clipboard!', 'success');
      } catch {
        showToast('Clipboard copy failed.', 'error');
      }
      return;
    }

    // Alternate email/phone chip click sets primary input
    const chipBtn = e.target.closest('[data-fill-input]');
    if (chipBtn) {
      const targetId = chipBtn.getAttribute('data-fill-input');
      const value = chipBtn.getAttribute('data-fill-value') || '';
      const input = document.getElementById(targetId);
      if (input) {
        input.value = value;
        showToast(`Selected ${value}`, 'info');
      }
      return;
    }

    // Modal open/close
    const openModalBtn = e.target.closest('[data-open-modal]');
    if (openModalBtn) {
      const modal = document.getElementById(openModalBtn.getAttribute('data-open-modal'));
      if (modal && typeof modal.showModal === 'function') modal.showModal();
      return;
    }

    const closeModalBtn = e.target.closest('[data-close-modal]');
    if (closeModalBtn) {
      const modal = closeModalBtn.closest('dialog');
      if (modal) modal.close();
      return;
    }

    // Show More / Show Less toggle on job post body
    const toggleBtn = e.target.closest('[data-toggle-post]');
    if (toggleBtn) {
      const id = toggleBtn.getAttribute('data-toggle-post');
      const bodyEl = document.getElementById(`post-body-${id}`);
      if (bodyEl) {
        const isCollapsed = bodyEl.classList.toggle('is-collapsed');
        toggleBtn.setAttribute('aria-expanded', String(!isCollapsed));
        toggleBtn.textContent = isCollapsed ? 'Show More \u25BE' : 'Show Less \u25B4';
      }
      return;
    }

    // Sync Full Posts (enrich existing incomplete DB posts)
    const enrichBtn = e.target.closest('[data-enrich-now]');
    if (enrichBtn) {
      const originalText = enrichBtn.textContent;
      enrichBtn.disabled = true;
      enrichBtn.textContent = 'Syncing Full Posts...';
      try {
        const res = await fetch('/api/enrich-now', { method: 'POST' });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          showToast(data.message || 'Sync failed.', 'error');
        } else {
          showToast(
            `Synced ${data.updated} posts! Duplicates removed: ${data.duplicatesRemoved}, Emails: ${data.emailsNowPresent}`,
            'success'
          );
          setTimeout(() => window.location.reload(), 900);
        }
      } catch (err) {
        showToast(`Sync error: ${err.message}`, 'error');
      } finally {
        enrichBtn.disabled = false;
        enrichBtn.textContent = originalText;
      }
      return;
    }

    // Fetch LinkedIn Now button
    const fetchBtn = e.target.closest('[data-fetch-now]');
    if (fetchBtn) {
      const track = fetchBtn.getAttribute('data-track') || 'all';
      const originalText = fetchBtn.textContent;
      fetchBtn.disabled = true;
      fetchBtn.textContent = 'Fetching LinkedIn...';
      try {
        const res = await fetch('/api/fetch-now', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ track }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          const errMsg = (data.errorMessages && data.errorMessages[0]) || data.message || 'Fetch failed.';
          showToast(errMsg, 'error');
        } else {
          showToast(
            `Done! Found: ${data.totalFound}, New saved: ${data.newSaved}, Emails: ${data.emailsExtracted}`,
            'success'
          );
          setTimeout(() => window.location.reload(), 900);
        }
      } catch (err) {
        showToast(`Fetch error: ${err.message}`, 'error');
      } finally {
        fetchBtn.disabled = false;
        fetchBtn.textContent = originalText;
      }
      return;
    }

    // Card job actions
    const actionBtn = e.target.closest('[data-job-action]');
    if (!actionBtn) return;

    const action = actionBtn.getAttribute('data-job-action');
    const jobId = actionBtn.getAttribute('data-job-id');
    const card = document.getElementById(`job-card-${jobId}`);
    if (!jobId || !card) return;

    const emailInput = document.getElementById(`email-${jobId}`);
    const phoneInput = document.getElementById(`phone-${jobId}`);
    const subjectInput = document.getElementById(`subject-${jobId}`);
    const bodyInput = document.getElementById(`body-${jobId}`);
    const primaryEmail = emailInput ? emailInput.value.trim() : '';
    const primaryPhone = phoneInput ? phoneInput.value.trim() : '';
    const subject = subjectInput ? subjectInput.value.trim() : undefined;
    const customBody = bodyInput ? bodyInput.value : undefined;

    if (action === 'delete' && !window.confirm('Is post ko MongoDB se delete karna hai?')) {
      return;
    }

    const originalLabel = actionBtn.textContent;
    actionBtn.disabled = true;
    if (action === 'approve') actionBtn.textContent = 'Sending...';

    try {
      let url = `/api/jobs/${jobId}/${action}`;
      let method = 'POST';
      let body = JSON.stringify({
        primaryEmail,
        primaryPhone,
        ...(action === 'approve' ? { subject, body: customBody } : {}),
      });

      if (action === 'save-contact') {
        url = `/api/jobs/${jobId}`;
        method = 'PATCH';
      } else if (action === 'delete') {
        url = `/api/jobs/${jobId}`;
        method = 'DELETE';
        body = undefined;
      }

      const res = await fetch(url, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body,
      });
      const data = await res.json();

      if (!res.ok || !data.ok) {
        showToast(data.message || 'Action failed.', 'error');
        if (data.code === 'MAIL_NOT_CONFIGURED' && data.gmailComposeUrl) {
          const fallbackHint = card.querySelector('.mail-fallback-hint');
          if (fallbackHint) fallbackHint.hidden = false;
        }
        return;
      }

      showToast(data.message || 'Updated!', 'success');
      if (action !== 'save-contact') {
        card.style.opacity = '0.45';
        setTimeout(() => window.location.reload(), 650);
      }
    } catch (err) {
      showToast(`Request error: ${err.message}`, 'error');
    } finally {
      actionBtn.disabled = false;
      actionBtn.textContent = originalLabel;
    }
  });
})();
