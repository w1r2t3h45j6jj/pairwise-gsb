(function () {
  'use strict';

  document.querySelectorAll('[data-dismiss-flash]').forEach(function (button) {
    button.addEventListener('click', function () {
      var alert = button.closest('.app-alert');
      if (alert) alert.remove();
    });
  });

  document.querySelectorAll('form[data-confirm]').forEach(function (form) {
    form.addEventListener('submit', function (event) {
      var message = form.getAttribute('data-confirm');
      if (message && !window.confirm(message)) {
        event.preventDefault();
      }
    });
  });

  document.querySelectorAll('[data-go-back]').forEach(function (button) {
    button.addEventListener('click', function () {
      if (window.history.length > 1) {
        window.history.back();
      } else {
        window.location.href = '/';
      }
    });
  });

  function splitTags(value) {
    return value.split(/[,，]/).map(function (part) {
      return part.trim();
    }).filter(Boolean);
  }

  document.querySelectorAll('[data-tag-append]').forEach(function (button) {
    button.addEventListener('click', function () {
      var inputId = button.getAttribute('data-tag-append');
      var tag = button.getAttribute('data-tag-value') || '';
      var input = document.getElementById(inputId);
      if (!input || !tag) return;

      var existing = splitTags(input.value);
      var exists = existing.some(function (item) {
        return item.toLowerCase() === tag.toLowerCase();
      });

      if (!exists) {
        existing.push(tag);
        input.value = existing.join(', ');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }

      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    });
  });

  document.querySelectorAll('[data-count-for]').forEach(function (counter) {
    var field = document.getElementById(counter.getAttribute('data-count-for'));
    if (!field) return;

    var max = Number(field.getAttribute('maxlength')) || 0;
    var formatter = new Intl.NumberFormat('zh-CN');

    function updateCount() {
      var length = Array.from(field.value).length;
      counter.textContent = max
        ? formatter.format(length) + ' / ' + formatter.format(max)
        : formatter.format(length) + ' 字';
    }

    field.addEventListener('input', updateCount);
    updateCount();
  });
}());
