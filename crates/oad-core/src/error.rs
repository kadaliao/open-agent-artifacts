use thiserror::Error;

#[derive(Debug, Error)]
pub enum Error {
    #[error("{0}")]
    NotFound(String),
    #[error("{0}")]
    BadRequest(String),
    #[error("{0}")]
    Unauthorized(String),
    #[error("{0}")]
    Forbidden(String),
    #[error("{0}")]
    Conflict(String),
    /// 有过、现在没了（邀请过期、撤销）。
    #[error("{0}")]
    Gone(String),
    /// 去别的网站取东西失败了（链接解析）。
    #[error("{0}")]
    BadGateway(String),
    #[error("存储出错：{0}")]
    Storage(String),
    #[error("内部错误：{0}")]
    Internal(String),
    /// 带自己的错误码和附加字段的错误（作品的版本冲突、改不上、状态冲突、超限、没声明能力……）。
    /// `status` 是 HTTP 状态码，`extra` 是要并进 `{ error: {...} }` 里的字段（JSON 对象，没有就是 null）。
    #[error("{message}")]
    Coded {
        status: u16,
        code: &'static str,
        message: String,
        extra: serde_json::Value,
    },
}

impl Error {
    /// 接口里的错误码。
    pub fn code(&self) -> &'static str {
        match self {
            Error::NotFound(_) => "not_found",
            Error::BadRequest(_) => "bad_request",
            Error::Unauthorized(_) => "unauthorized",
            Error::Forbidden(_) => "forbidden",
            Error::Conflict(_) => "conflict",
            Error::Gone(_) => "gone",
            Error::BadGateway(_) => "bad_gateway",
            Error::Storage(_) | Error::Internal(_) => "internal",
            Error::Coded { code, .. } => code,
        }
    }

    /// 带错误码的错误（附加字段 extra 是 JSON 对象或 null）。
    pub fn coded(
        status: u16,
        code: &'static str,
        message: impl Into<String>,
        extra: serde_json::Value,
    ) -> Error {
        Error::Coded {
            status,
            code,
            message: message.into(),
            extra,
        }
    }
}

impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        Error::Storage(e.to_string())
    }
}

impl From<oad_doc::Error> for Error {
    fn from(e: oad_doc::Error) -> Self {
        match e {
            oad_doc::Error::NoBlock(id) => Error::NotFound(format!("找不到块 {id}")),
            e => Error::BadRequest(e.to_string()),
        }
    }
}

pub type Result<T> = std::result::Result<T, Error>;
