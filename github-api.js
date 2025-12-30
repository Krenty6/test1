/**
 * GitHub Cloud Storage для новогоднего опроса
 * Использует GitHub Issues API для хранения данных
 */

class GitHubCloudStorage {
    constructor() {
        this.owner = '';
        this.repo = '';
        this.issueNumber = 1;
        this.token = '';
        this.isConfigured = false;
        this.baseUrl = 'https://api.github.com';
        this.issueCache = null;
    }

    /**
     * Инициализация из localStorage
     */
    init() {
        try {
            const settings = JSON.parse(localStorage.getItem('githubSurveySettings') || '{}');
            if (settings.owner && settings.repo && settings.issueNumber) {
                this.owner = settings.owner;
                this.repo = settings.repo;
                this.issueNumber = settings.issueNumber;
                this.token = settings.token || '';
                this.isConfigured = true;
                
                console.log("GitHub Cloud Storage инициализирован:", {
                    owner: this.owner,
                    repo: this.repo,
                    issueNumber: this.issueNumber,
                    hasToken: !!this.token
                });
                
                return true;
            }
        } catch (error) {
            console.error("Ошибка инициализации GitHub Storage:", error);
        }
        return false;
    }

    /**
     * Сохранение настроек
     */
    saveSettings(owner, repo, issueNumber, token) {
        this.owner = owner.trim();
        this.repo = repo.trim();
        this.issueNumber = parseInt(issueNumber);
        this.token = token ? token.trim() : '';
        this.isConfigured = true;
        
        // Сохраняем в localStorage (токен сохраняется частично для отображения)
        localStorage.setItem('githubSurveySettings', JSON.stringify({
            owner: this.owner,
            repo: this.repo,
            issueNumber: this.issueNumber,
            token: this.token ? this.token.substring(0, 10) + '...' : '',
            hasToken: !!this.token,
            configuredAt: new Date().toISOString()
        }));
        
        console.log("Настройки GitHub сохранены");
        return true;
    }

    /**
     * Проверка подключения к GitHub
     */
    async testConnection() {
        if (!this.isConfigured) {
            throw new Error("GitHub Storage не настроен");
        }
        
        try {
            const response = await fetch(`${this.baseUrl}/repos/${this.owner}/${this.repo}`, {
                headers: this.getHeaders(),
                cache: 'no-cache'
            });
            
            if (response.status === 404) {
                throw new Error("Репозиторий не найден");
            }
            
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}: ${response.statusText}`);
            }
            
            // Проверяем доступ к Issue
            const issueResponse = await fetch(
                `${this.baseUrl}/repos/${this.owner}/${this.repo}/issues/${this.issueNumber}`,
                {
                    headers: this.getHeaders(),
                    cache: 'no-cache'
                }
            );
            
            if (issueResponse.status === 404) {
                throw new Error(`Issue #${this.issueNumber} не найден`);
            }
            
            if (!issueResponse.ok) {
                throw new Error(`Не удалось получить доступ к Issue: HTTP ${issueResponse.status}`);
            }
            
            return true;
        } catch (error) {
            console.error("Ошибка проверки подключения к GitHub:", error);
            throw error;
        }
    }

    /**
     * Сохранение данных опроса
     */
    async saveSurveyData(userData, answers) {
        if (!this.isConfigured) {
            throw new Error("GitHub Storage не настроен");
        }
        
        try {
            // Получаем IP адрес для дополнительной информации
            let ipAddress = 'unknown';
            try {
                const ipResponse = await fetch('https://api.ipify.org?format=json');
                const ipData = await ipResponse.json();
                ipAddress = ipData.ip;
            } catch (ipError) {
                console.warn("Не удалось получить IP адрес:", ipError);
            }
            
            // Формируем данные для сохранения
            const surveyData = {
                userId: userData.id.toString(),
                username: userData.username,
                email: userData.email,
                answers: answers,
                timestamp: new Date().toISOString(),
                source: 'new-year-survey-2026',
                version: '1.0',
                ipAddress: ipAddress
            };
            
            // Создаем форматированный комментарий
            const commentBody = this.formatComment(surveyData);
            
            // Отправляем комментарий в Issue
            const response = await fetch(
                `${this.baseUrl}/repos/${this.owner}/${this.repo}/issues/${this.issueNumber}/comments`,
                {
                    method: 'POST',
                    headers: this.getHeaders(),
                    body: JSON.stringify({
                        body: commentBody
                    })
                }
            );
            
            if (!response.ok) {
                const errorText = await response.text();
                throw new Error(`HTTP ${response.status}: ${errorText}`);
            }
            
            // Инвалидируем кеш
            this.issueCache = null;
            
            console.log("Данные успешно сохранены в GitHub");
            return true;
        } catch (error) {
            console.error("Ошибка сохранения в GitHub:", error);
            
            // Если ошибка авторизации, предлагаем перезайти
            if (error.message.includes('401') || error.message.includes('403')) {
                throw new Error("Ошибка авторизации. Проверьте GitHub Token.");
            }
            
            throw error;
        }
    }

    /**
     * Загрузка всех данных из GitHub
     */
    async loadAllData() {
        if (!this.isConfigured) {
            return { allAnswers: {}, completions: [] };
        }
        
        try {
            // Используем кеш, если данные уже загружены
            if (this.issueCache) {
                return this.issueCache;
            }
            
            // Загружаем все комментарии
            const comments = await this.getAllComments();
            const allAnswers = {};
            const completions = [];
            
            // Парсим каждый комментарий
            for (const comment of comments) {
                try {
                    const surveyData = this.parseComment(comment.body);
                    if (surveyData && surveyData.userId && surveyData.answers) {
                        allAnswers[surveyData.userId] = surveyData.answers;
                        completions.push({
                            userId: surveyData.userId,
                            username: surveyData.username,
                            email: surveyData.email,
                            date: surveyData.timestamp,
                            commentId: comment.id,
                            ipAddress: surveyData.ipAddress || 'unknown'
                        });
                    }
                } catch (parseError) {
                    console.warn("Ошибка парсинга комментария:", parseError);
                    // Пропускаем некорректные комментарии
                }
            }
            
            // Кешируем результат
            this.issueCache = { allAnswers, completions };
            
            console.log(`Загружено ${completions.length} записей из GitHub`);
            return { allAnswers, completions };
        } catch (error) {
            console.error("Ошибка загрузки данных из GitHub:", error);
            
            // Если ошибка авторизации, сбрасываем настройки
            if (error.message.includes('401') || error.message.includes('403')) {
                this.isConfigured = false;
                localStorage.removeItem('githubSurveySettings');
                throw new Error("Ошибка авторизации. Настройки сброшены.");
            }
            
            return { allAnswers: {}, completions: [] };
        }
    }

    /**
     * Получение всех комментариев Issue
     */
    async getAllComments() {
        const allComments = [];
        let page = 1;
        const perPage = 100;
        
        try {
            while (true) {
                const response = await fetch(
                    `${this.baseUrl}/repos/${this.owner}/${this.repo}/issues/${this.issueNumber}/comments?page=${page}&per_page=${perPage}`,
                    {
                        headers: this.getHeaders(),
                        cache: 'no-cache'
                    }
                );
                
                if (!response.ok) {
                    throw new Error(`HTTP ${response.status}: ${response.statusText}`);
                }
                
                const comments = await response.json();
                
                if (comments.length === 0) {
                    break;
                }
                
                allComments.push(...comments);
                
                // Если получено меньше комментариев, чем запрошено, значит это последняя страница
                if (comments.length < perPage) {
                    break;
                }
                
                page++;
            }
            
            return allComments;
        } catch (error) {
            console.error("Ошибка получения комментариев:", error);
            throw error;
        }
    }

    /**
     * Форматирование комментария для GitHub
     */
    formatComment(surveyData) {
        const date = new Date(surveyData.timestamp);
        const formattedDate = date.toLocaleString('ru-RU', {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
        
        return `## 📊 Ответ от ${surveyData.username}\n\n` +
               `**Дата:** ${formattedDate}\n` +
               `**Email:** ${surveyData.email}\n` +
               `**IP:** ${surveyData.ipAddress}\n\n` +
               '### Данные ответов:\n\n' +
               '```json\n' +
               JSON.stringify(surveyData, null, 2) +
               '\n```\n\n' +
               '---\n' +
               `*Сгенерировано Новогодним Опросецом 2026*`;
    }

    /**
     * Парсинг комментария из GitHub
     */
    parseComment(commentBody) {
        try {
            // Ищем JSON блок в комментарии
            const jsonMatch = commentBody.match(/```json\n([\s\S]*?)\n```/);
            if (!jsonMatch) {
                return null;
            }
            
            const jsonStr = jsonMatch[1];
            const data = JSON.parse(jsonStr);
            
            // Валидация данных
            if (!data.userId || !data.answers || !data.timestamp) {
                return null;
            }
            
            return data;
        } catch (error) {
            console.warn("Ошибка парсинга JSON из комментария:", error);
            return null;
        }
    }

    /**
     * Получение заголовков для запросов к GitHub API
     */
    getHeaders() {
        const headers = {
            'Accept': 'application/vnd.github.v3+json',
            'Content-Type': 'application/json'
        };
        
        if (this.token) {
            headers['Authorization'] = `token ${this.token}`;
        }
        
        return headers;
    }

    /**
     * Получение информации о текущих настройках
     */
    getSettingsInfo() {
        if (!this.isConfigured) {
            return {
                configured: false,
                message: "Облачное хранилище не настроено"
            };
        }
        
        return {
            configured: true,
            owner: this.owner,
            repo: this.repo,
            issueNumber: this.issueNumber,
            hasToken: !!this.token,
            message: `GitHub: ${this.owner}/${this.repo} (Issue #${this.issueNumber})`
        };
    }

    /**
     * Очистка кеша
     */
    clearCache() {
        this.issueCache = null;
        console.log("Кеш GitHub очищен");
    }

    /**
     * Удаление данных (очистка всех комментариев)
     * Внимание: Эта операция необратима!
     */
    async clearAllData() {
        if (!this.isConfigured) {
            throw new Error("GitHub Storage не настроен");
        }
        
        if (!this.token) {
            throw new Error("Для удаления данных требуется GitHub Token");
        }
        
        try {
            const comments = await this.getAllComments();
            let deletedCount = 0;
            
            // Удаляем каждый комментарий
            for (const comment of comments) {
                try {
                    await fetch(
                        `${this.baseUrl}/repos/${this.owner}/${this.repo}/issues/comments/${comment.id}`,
                        {
                            method: 'DELETE',
                            headers: this.getHeaders()
                        }
                    );
                    deletedCount++;
                    
                    // Небольшая задержка, чтобы не превысить лимиты GitHub API
                    await new Promise(resolve => setTimeout(resolve, 100));
                } catch (error) {
                    console.warn(`Не удалось удалить комментарий ${comment.id}:`, error);
                }
            }
            
            // Очищаем кеш
            this.clearCache();
            
            console.log(`Удалено ${deletedCount} комментариев`);
            return deletedCount;
        } catch (error) {
            console.error("Ошибка удаления данных:", error);
            throw error;
        }
    }
}

// Создаем глобальный экземпляр для использования в script.js
const githubStorage = new GitHubCloudStorage();