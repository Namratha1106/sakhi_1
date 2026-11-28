// Authentication form handling
document.addEventListener('DOMContentLoaded', () => {
  lucide.createIcons();
  
  const isLoginPage = window.location.pathname === '/login';
  const isSignupPage = window.location.pathname === '/signup';
  
  if (isLoginPage) {
    handleLoginForm();
  } else if (isSignupPage) {
    handleSignupForm();
  }
  
  // Password toggle functionality
  setupPasswordToggles();
});

function setupPasswordToggles() {
  document.querySelectorAll('.password-toggle').forEach(button => {
    button.addEventListener('click', () => {
      const input = button.previousElementSibling;
      const icon = button.querySelector('i');
      
      if (input.type === 'password') {
        input.type = 'text';
        icon.setAttribute('data-lucide', 'eye-off');
      } else {
        input.type = 'password';
        icon.setAttribute('data-lucide', 'eye');
      }
      lucide.createIcons();
    });
  });
}

function handleLoginForm() {
  const form = document.getElementById('login-form');
  const errorDiv = document.getElementById('login-error');
  const submitButton = document.getElementById('login-button');
  const buttonText = submitButton.querySelector('span:first-child');
  const buttonLoader = submitButton.querySelector('.button-loader');
  
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    
    const email = document.getElementById('email').value;
    const password = document.getElementById('password').value;
    
    // Show loading state
    submitButton.disabled = true;
    buttonText.hidden = true;
    buttonLoader.hidden = false;
    errorDiv.hidden = true;
    
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });
      
      const data = await response.json();
      
      if (response.ok) {
        showToast('Login successful! Redirecting...', 'success');
        setTimeout(() => {
          window.location.href = '/';
        }, 1000);
      } else {
        errorDiv.textContent = data.error || 'Login failed. Please try again.';
        errorDiv.hidden = false;
      }
    } catch (error) {
      errorDiv.textContent = 'Network error. Please check your connection.';
      errorDiv.hidden = false;
    } finally {
      submitButton.disabled = false;
      buttonText.hidden = false;
      buttonLoader.hidden = true;
    }
  });
}

function handleSignupForm() {
  const form = document.getElementById('signup-form');
  const errorDiv = document.getElementById('signup-error');
  const submitButton = document.getElementById('signup-button');
  const buttonText = submitButton.querySelector('span:first-child');
  const buttonLoader = submitButton.querySelector('.button-loader');
  
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    
    const full_name = document.getElementById('full_name').value;
    const email = document.getElementById('email').value;
    const password = document.getElementById('password').value;
    const confirm_password = document.getElementById('confirm_password').value;
    
    // Client-side validation
    if (password !== confirm_password) {
      errorDiv.textContent = 'Passwords do not match.';
      errorDiv.hidden = false;
      return;
    }
    
    if (password.length < 6) {
      errorDiv.textContent = 'Password must be at least 6 characters.';
      errorDiv.hidden = false;
      return;
    }
    
    // Show loading state
    submitButton.disabled = true;
    buttonText.hidden = true;
    buttonLoader.hidden = false;
    errorDiv.hidden = true;
    
    try {
      const response = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ full_name, email, password, confirm_password })
      });
      
      const data = await response.json();
      
      if (response.ok) {
        showToast('Account created successfully! Redirecting...', 'success');
        setTimeout(() => {
          window.location.href = '/';
        }, 1000);
      } else {
        errorDiv.textContent = data.error || 'Signup failed. Please try again.';
        errorDiv.hidden = false;
      }
    } catch (error) {
      errorDiv.textContent = 'Network error. Please check your connection.';
      errorDiv.hidden = false;
    } finally {
      submitButton.disabled = false;
      buttonText.hidden = false;
      buttonLoader.hidden = true;
    }
  });
}

function showToast(message, type = 'info') {
  const toastRegion = document.getElementById('toast-region');
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.textContent = message;
  
  if (type === 'success') {
    toast.style.background = '#10b981';
  } else if (type === 'error') {
    toast.style.background = '#ef4444';
  }
  
  toastRegion.appendChild(toast);
  
  setTimeout(() => {
    toast.style.opacity = '0';
    setTimeout(() => toast.remove(), 300);
  }, 3000);
}
